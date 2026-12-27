# VitalFuel — All-Nutrient Energy-First Tracker (88 → 56 kg)

A local-first React + Vite + TypeScript nutrition tracker built to track **all 59 nutrients** while keeping your energy, hormones, and lean muscle protected on your journey from **88 kg to 56 kg**.

## Features

- **59 Tracked Nutrients** across 8 categories:
  - Energy & Macros (9): Calories, Protein, Carbs, Fiber, Total Sugars, Added Sugars, Fat, Water, Alcohol
  - Fatty Acids & Lipids (7): Saturated, MUFA, PUFA, Trans Fat, Omega-3, Omega-6, Cholesterol
  - Fat-Soluble Vitamins (4): A, D, E, K
  - Water-Soluble Vitamins (10): C, B1, B2, B3, B5, B6, Biotin (B7), Folate (B9), B12, Choline
  - Major Minerals & Electrolytes (6): Calcium, Phosphorus, Magnesium, Sodium, Potassium, Chloride
  - Trace Minerals (9): Iron, Zinc, Copper, Manganese, Selenium, Iodine, Chromium, Molybdenum, Fluoride
  - Essential Amino Acids (9): Histidine, Isoleucine, Leucine, Lysine, Methionine, Phenylalanine, Threonine, Tryptophan, Valine
  - Bioactives & Energy Factors (5): Caffeine, Glycemic Load (est.), Betaine, Lutein + Zeaxanthin, Lycopene
- **Energy-First Weight Loss Engine**:
  - Mifflin-St Jeor TDEE recalculated dynamically as your weight drops
  - **Calorie Floor Guard** (prevents extreme deficits below safe minimums)
  - **Energy Readiness Score (0–100)** + Smart Gap Filler recommending low-calorie foods for your exact missing nutrients
  - Iron + Vitamin C absorption pairing hints, B12/Magnesium/Omega-6:3 alerts, Tolerable Upper Limit (UL) warnings
  - Projected milestones & scheduled maintenance **diet break calendar**
- **Built-in Indian + Global Food Database** (USDA/IFCT-grounded) + Custom Food Builder
- **Live Food API Search**: Open Food Facts (no key needed) + USDA FoodData Central (uses `DEMO_KEY` or your free key)
- **Web Recipe Search & Importer**:
  - **Gemini Google Search Grounding** (add your Gemini API key in Settings for 1-click Google recipe search & structured ingredient extraction with source citations)
  - **One-click Google Recipe Search launcher** (free, no key needed)
  - **Recipe Website URL Importer** (`/api/import-recipe` Vite middleware extracting `schema.org/Recipe` JSON-LD)
  - **Offline Ingredient Text Parser** (handles cups, katori, tbsp, tsp, g, kg, oz, ml, fractions)
- **100% Local Persistence** (`localStorage`) with JSON backup/restore & CSV food log export.

## How to Run

Make sure [Node.js LTS](https://nodejs.org/) is installed, then double-click `start-app.bat` or run:

```powershell
cd C:\Users\sreya\Desktop\nutrition-tracker
npm install
npm run dev
```

Your browser will open automatically at `http://localhost:5173`.
