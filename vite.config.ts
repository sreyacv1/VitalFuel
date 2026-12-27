import { defineConfig, type Plugin } from 'vite';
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

function recipeImportPlugin(): Plugin {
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
    },
  };
}

export default defineConfig({
  plugins: [react(), recipeImportPlugin()],
  server: {
    port: 5173,
    open: true,
  },
});
