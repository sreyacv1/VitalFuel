import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function isBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local')
  ) {
    return true;
  }
  const parts = lower.split('.').map(Number);
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  return false;
}

function findRecipeNode(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findRecipeNode(item);
      if (found) return found;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  const typeField = obj['@type'];
  if (
    typeField === 'Recipe' ||
    (Array.isArray(typeField) && typeField.includes('Recipe'))
  ) {
    return obj;
  }
  if (obj['@graph']) return findRecipeNode(obj['@graph']);
  return null;
}

function parseServings(raw: unknown): number {
  if (typeof raw === 'number' && raw > 0) return raw;
  const text = Array.isArray(raw) ? String(raw[0] ?? '') : String(raw ?? '');
  const match = text.match(/(\d+(?:\.\d+)?)/);
  return match ? Math.max(1, Math.round(Number(match[1]))) : 4;
}

function decodeHtml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function recipeImportPlugin(geminiEnvKey: string): Plugin {
  return {
    name: 'vitalfuel-recipe-import',
    configureServer(server) {
      server.middlewares.use('/api/import-recipe', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        try {
          const reqUrl = new URL(req.url ?? '', 'http://localhost');
          const target = reqUrl.searchParams.get('url');
          if (!target) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'Missing ?url= parameter' }));
            return;
          }
          const parsed = new URL(target);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'Only http/https URLs are allowed.' }));
            return;
          }
          if (isBlockedHost(parsed.hostname)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'Private or local addresses are not allowed.' }));
            return;
          }

          const upstream = await fetch(parsed.toString(), {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              Accept: 'text/html,application/xhtml+xml',
            },
            signal: AbortSignal.timeout(10000),
          });

          if (!upstream.ok) {
            res.statusCode = 502;
            res.end(
              JSON.stringify({
                error: `Website returned HTTP ${upstream.status}. You can copy and paste the ingredient list directly below instead.`,
              })
            );
            return;
          }

          const html = await upstream.text();
          const scriptRegex =
            /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
          let match: RegExpExecArray | null;
          let recipe: Record<string, unknown> | null = null;

          while ((match = scriptRegex.exec(html)) !== null) {
            try {
              const json = JSON.parse(match[1].trim());
              recipe = findRecipeNode(json);
              if (recipe) break;
            } catch {
              // ignore invalid JSON-LD block
            }
          }

          if (!recipe) {
            res.statusCode = 422;
            res.end(
              JSON.stringify({
                error:
                  'No structured Recipe data (JSON-LD) found on that page. Please copy and paste the ingredient list into the box below, or use Gemini Google Search.',
              })
            );
            return;
          }

          const rawIngredients = Array.isArray(recipe.recipeIngredient)
            ? recipe.recipeIngredient.map((i) => decodeHtml(String(i)).trim()).filter(Boolean)
            : [];

          let instructions = '';
          if (typeof recipe.recipeInstructions === 'string') {
            instructions = decodeHtml(recipe.recipeInstructions);
          } else if (Array.isArray(recipe.recipeInstructions)) {
            instructions = recipe.recipeInstructions
              .map((step, idx) => {
                if (typeof step === 'string') return `${idx + 1}. ${decodeHtml(step)}`;
                if (step && typeof step === 'object' && 'text' in step) {
                  return `${idx + 1}. ${decodeHtml(String((step as Record<string, unknown>).text))}`;
                }
                return '';
              })
              .filter(Boolean)
              .join('\n');
          }

          res.statusCode = 200;
          res.end(
            JSON.stringify({
              title: decodeHtml(String(recipe.name ?? 'Imported Recipe')),
              servings: parseServings(recipe.recipeYield),
              ingredients: rawIngredients,
              instructions,
              sourceUrl: parsed.toString(),
              prepTime: String(recipe.prepTime ?? ''),
              cookTime: String(recipe.cookTime ?? ''),
            })
          );
        } catch (err) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              error:
                err instanceof Error
                  ? `Could not fetch recipe: ${err.message}. Try pasting the ingredients directly.`
                  : 'Failed to import recipe URL.',
            })
          );
        }
      });

      server.middlewares.use('/api/gemini-search', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed. Use POST.' }));
          return;
        }

        try {
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          const MAX_BYTES = 1024 * 1024;
          for await (const chunk of req) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buf.length;
            if (totalBytes > MAX_BYTES) {
              res.statusCode = 413;
              res.end(JSON.stringify({ error: 'Request payload too large.' }));
              return;
            }
            chunks.push(buf);
          }

          const rawBody = Buffer.concat(chunks).toString('utf8');
          const body = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
          const query = typeof body.query === 'string' ? body.query.trim() : '';
          const model =
            typeof body.model === 'string' && body.model.trim()
              ? body.model.trim()
              : 'gemini-4-hydrogen';
          const clientKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
          const apiKey = geminiEnvKey || clientKey;

          if (!query) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'Please enter a recipe query to search.' }));
            return;
          }

          if (!apiKey) {
            res.statusCode = 400;
            res.end(
              JSON.stringify({
                error:
                  'No Gemini API key configured. Add GEMINI_API_KEY in a local .env file (recommended) or in Settings → Gemini API Key.',
              })
            );
            return;
          }

          const upstream = await fetch(
            'https://generativelanguage.googleapis.com/v1beta/interactions',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey,
                'Api-Revision': '2026-05-20',
              },
              body: JSON.stringify({
                model,
                input: `Search Google for a healthy, well-rated recipe for: "${query}". Extract the recipe title, exact number of servings, every ingredient with clear metric or standard quantities (one ingredient per line, e.g. "200 g low-fat paneer" or "1 tbsp olive oil"), brief cooking instructions, and the source URL.`,
                tools: [{ type: 'google_search' }, { type: 'url_context' }],
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                  schema: {
                    type: 'object',
                    properties: {
                      title: { type: 'string' },
                      servings: { type: 'number' },
                      ingredients: { type: 'array', items: { type: 'string' } },
                      instructions: { type: 'string' },
                      sourceUrl: { type: 'string' },
                    },
                    required: ['title', 'servings', 'ingredients', 'instructions'],
                  },
                },
              }),
              signal: AbortSignal.timeout(30000),
            }
          );

          if (!upstream.ok) {
            const errText = await upstream.text().catch(() => '');
            res.statusCode = upstream.status;
            res.end(
              JSON.stringify({
                error: `Gemini Search API failed (HTTP ${upstream.status}): ${errText.slice(0, 260)}`,
              })
            );
            return;
          }

          const payload = (await upstream.json()) as {
            steps?: Array<{
              type?: string;
              content?: Array<{
                type?: string;
                text?: string;
                annotations?: Array<{ type?: string; url?: string; title?: string }>;
              }>;
            }>;
          };

          const steps = Array.isArray(payload.steps) ? payload.steps : [];
          let textOutput = '';
          const citations: { title: string; url: string }[] = [];
          const seenUrls = new Set<string>();

          for (const step of steps) {
            if (step?.type === 'model_output' && Array.isArray(step.content)) {
              for (const block of step.content) {
                if (block?.type === 'text' && typeof block.text === 'string') {
                  textOutput += block.text;
                }
                if (Array.isArray(block?.annotations)) {
                  for (const ann of block.annotations) {
                    if (ann?.type === 'url_citation' && ann.url && !seenUrls.has(ann.url)) {
                      seenUrls.add(ann.url);
                      citations.push({ title: ann.title || ann.url, url: ann.url });
                    }
                  }
                }
              }
            }
          }

          if (!textOutput) {
            res.statusCode = 502;
            res.end(
              JSON.stringify({
                error: 'Gemini returned an empty response. Please try a different recipe query.',
              })
            );
            return;
          }

          const parsed = JSON.parse(textOutput) as {
            title?: string;
            servings?: number;
            ingredients?: unknown[];
            instructions?: string;
            sourceUrl?: string;
          };

          res.statusCode = 200;
          res.end(
            JSON.stringify({
              title: parsed.title || query,
              servings: Math.max(1, Number(parsed.servings) || 2),
              ingredients: Array.isArray(parsed.ingredients)
                ? parsed.ingredients.map((i) => String(i))
                : [],
              instructions: parsed.instructions || '',
              sourceUrl: parsed.sourceUrl || citations[0]?.url,
              citations,
            })
          );
        } catch (err) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              error:
                err instanceof Error
                  ? `Gemini proxy error: ${err.message}`
                  : 'Unexpected error calling Gemini Search API.',
            })
          );
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const geminiEnvKey = (env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim();
  return {
    plugins: [react(), recipeImportPlugin(geminiEnvKey)],
    server: {
      port: 5173,
      open: true,
    },
  };
});
