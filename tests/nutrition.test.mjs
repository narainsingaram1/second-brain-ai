// Nutrition tracker in the Health workspace: food database search, macro & micronutrient scaling,
// TDEE calculator, assistant tools, and Supabase record validation for nutritionLogs & customFoods.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { owner, supabaseLikeDatabase } from './helpers/supabaseDb.mjs';

const server = await createServer({ cacheDir: '/tmp/synapse-nutrition-test-cache', configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule(path);

const N = await load('/src/utils/nutrition.ts');
const F = await load('/src/utils/foodDatabase.ts');
const { prepareMutation, applyMutation, mutationRecords, executeRead } = await load('/src/services/brainTools.ts');
const { approvalReason } = await load('/src/services/actionPolicy.ts');

test('food database has 200+ core USDA foods with vitamins/minerals and scales portions accurately', () => {
  assert.ok(F.CORE_FOODS.length >= 200, `expected >= 200 core foods, got ${F.CORE_FOODS.length}`);
  assert.equal(new Set(F.CORE_FOODS.map(f => f.id)).size, F.CORE_FOODS.length, 'food IDs are unique');

  const chicken = F.searchLocalFoods('chicken breast')[0];
  assert.ok(chicken, 'found chicken breast');
  assert.ok((chicken.nutrientsPer100g.calories || 0) > 100);
  assert.ok((chicken.nutrientsPer100g.proteinG || 0) > 20);
  assert.ok((chicken.nutrientsPer100g.sodiumMg || 0) > 0);
  assert.ok((chicken.nutrientsPer100g.vitaminB3Mg || 0) > 5);

  const scaled = N.scaleNutrients(chicken.nutrientsPer100g, 200);
  assert.equal(Math.round(scaled.calories), Math.round(chicken.nutrientsPer100g.calories * 2));
  assert.equal(Math.round(scaled.proteinG), Math.round(chicken.nutrientsPer100g.proteinG * 2));

  // Alias search works
  const pb = F.searchLocalFoods('pb')[0];
  assert.ok(pb && /peanut butter/i.test(pb.name));
});

test('daily summary, micronutrient contributors, trends and TDEE calculator work end-to-end', () => {
  const tdee = N.calculateTdeeGoals({ weightKg: 80, heightCm: 180, age: 28, sex: 'male', activity: 'moderate', goal: 'lose' });
  assert.ok(tdee.bmr > 1600 && tdee.tdee > 2400);
  assert.equal(tdee.calories, Math.round((tdee.tdee - 400) / 10) * 10);
  assert.equal(tdee.proteinG, 160);

  const log1 = N.normalizeNutritionLog({
    id: 'l1', date: '2026-11-28', meal: 'breakfast', foodId: 'f1', name: 'Oats', source: 'usda',
    amount: 1, unit: '1 cup', grams: 80,
    nutrients: { calories: 300, proteinG: 10, carbsG: 54, fatG: 5, fiberG: 8, sugarG: 1, sodiumMg: 2, ironMg: 3.4 },
  });
  const log2 = N.normalizeNutritionLog({
    id: 'l2', date: '2026-11-28', meal: 'lunch', foodId: 'f2', name: 'Chicken Breast', source: 'usda',
    amount: 200, unit: 'g', grams: 200,
    nutrients: { calories: 330, proteinG: 62, carbsG: 0, fatG: 7.2, sodiumMg: 148, vitaminB3Mg: 27.4 },
  });
  const profile = { sex: 'male', nutrition: { calories: 2200, proteinG: 160, carbsG: 220, fatG: 70, sodiumMaxMg: 2300 } };
  const summary = N.dailyNutritionSummary([log1, log2], '2026-11-28', profile);
  assert.equal(summary.calorieBalance.consumed, 630);
  assert.equal(summary.calorieBalance.remaining, 1570);
  assert.equal(summary.totals.proteinG, 72);
  assert.equal(summary.netCarbsG, 46);
  assert.equal(summary.byMeal.breakfast.logs.length, 1);
  assert.equal(summary.byMeal.lunch.logs.length, 1);

  const sodiumProgress = summary.progress.find(p => p.def.key === 'sodiumMg');
  assert.equal(sodiumProgress.contributors[0].name, 'Chicken Breast');

  const trends = N.nutritionTrends([log1, log2], 7, '2026-11-28', profile);
  assert.equal(trends.loggedDays, 1);
  assert.equal(trends.streak, 1);
  assert.equal(trends.avgCalories, 630);
});

const emptyState = () => ({
  userId: 'u', tasks: [], goals: [], habits: [], journalEntries: [], knowledgeItems: [], trackerItems: [], events: [], noteFolders: [],
  workspaces: [{ id: 'h', name: 'Health', description: '', template: 'health', color: 'rose', notes: '', createdAt: '2026-01-01', health: { weightUnit: 'lb' } }],
  sections: ['Inbox'], subsections: { Inbox: ['General'] }, chatHistory: [], openRouterKey: '', selectedModel: '', theme: 'light',
  study: { courses: [], folders: [], documents: [], decks: [], quizzes: [] },
});
const run = (state, tool, args) => {
  const m = prepareMutation(tool, args, state);
  if (m.expected) assert.deepEqual(mutationRecords(state, m.type).find(r => r.id === m.record.id), m.expected);
  return applyMutation(state, m);
};

test('the assistant searches foods, sets nutrition goals, logs/edits/deletes food & custom foods', async () => {
  let s = emptyState();
  // Search foods
  const found = (await executeRead('search_foods', { query: 'chicken breast' }, s, '')).output;
  assert.ok(found.total > 0 && found.foods[0].nutrientsPer100g.proteinG > 15);

  // Set nutrition goals via update_health_profile
  s = run(s, 'update_health_profile', { calorieGoal: 2400, proteinGoalG: 180, carbsGoalG: 240, fatGoalG: 80, sodiumMaxMg: 2000 });
  assert.deepEqual(s.workspaces[0].health.nutrition, { calories: 2400, proteinG: 180, carbsG: 240, fatG: 80, sodiumMaxMg: 2000 });

  // Create custom food
  s = run(s, 'create_custom_food', { name: 'Whey Shake', servingLabel: '1 scoop', servingGrams: 32, calories: 130, proteinG: 25, carbsG: 3, fatG: 1.5, sodiumMg: 120 });
  const cf = s.customFoods[0];
  assert.equal(cf.name, 'Whey Shake');
  assert.ok(Math.abs(cf.nutrientsPer100g.proteinG - 78.13) < 0.2);

  // Update custom food
  s = run(s, 'update_custom_food', { foodId: cf.id, newName: 'Isolate Shake', favorite: true });
  assert.equal(s.customFoods[0].name, 'Isolate Shake');
  assert.equal(s.customFoods[0].favorite, true);

  // Log food from custom food & from built-in DB
  s = run(s, 'log_food', { date: '2026-11-28', meal: 'breakfast', foodId: cf.id, amount: 2, unit: '1 scoop' });
  assert.equal(s.nutritionLogs.length, 1);
  assert.equal(s.nutritionLogs[0].grams, 64);
  assert.ok(Math.abs(s.nutritionLogs[0].nutrients.proteinG - 50) < 0.5);

  s = run(s, 'log_food', { date: '2026-11-28', meal: 'lunch', foodName: 'Chicken, broilers or fryers, breast, meat only, cooked, roasted', amount: 150, unit: 'g' });
  assert.equal(s.nutritionLogs.length, 2);
  assert.ok(s.nutritionLogs[1].nutrients.proteinG > 40);

  // Update food log amount -> rescales nutrients
  const firstId = s.nutritionLogs[0].id;
  s = run(s, 'update_food_log', { logId: firstId, amount: 1, meal: 'snack' });
  assert.equal(s.nutritionLogs[0].meal, 'snack');
  assert.equal(s.nutritionLogs[0].grams, 32);
  assert.ok(Math.abs(s.nutritionLogs[0].nutrients.proteinG - 25) < 0.5);

  // Read nutrition_summary
  const summary = (await executeRead('nutrition_summary', { date: '2026-11-28' }, s, '')).output;
  assert.equal(summary.targets.calories, 2400);
  assert.equal(summary.today.entries, 2);
  assert.ok(summary.today.proteinG > 65);

  // Deletions require approval
  assert.match(approvalReason('delete_food_log', { untrustedRead: false, changes: 0, askBeforeChanges: false }), /approval/);
  assert.match(approvalReason('delete_custom_food', { untrustedRead: false, changes: 0, askBeforeChanges: false }), /approval/);
  s = run(s, 'delete_food_log', { logId: firstId });
  assert.equal(s.nutritionLogs.length, 1);
  s = run(s, 'delete_custom_food', { foodId: cf.id });
  assert.equal(s.customFoods.length, 0);
});

test('database: nutritionLogs and customFoods are valid record collections with schema checks', async () => {
  const { db, asUser } = await supabaseLikeDatabase();
  try {
    await asUser(owner);
    const valid = async (collection, data) =>
      (await db.query('select public.valid_record($1, $2, $3::jsonb) as ok', [collection, data.id, JSON.stringify(data)])).rows[0].ok;

    const log = {
      id: 'nl-1', date: '2026-11-28', meal: 'lunch', foodId: 'usda-171477', name: 'Chicken breast',
      source: 'usda', amount: 150, unit: 'g', grams: 150, nutrients: { calories: 247.5, proteinG: 46.5 },
      createdAt: '2026-11-28T12:00:00Z', updatedAt: '2026-11-28T12:00:00Z',
    };
    assert.equal(await valid('nutritionLogs', log), true);
    assert.equal(await valid('nutritionLogs', { ...log, meal: 'brunch' }), false);
    assert.equal(await valid('nutritionLogs', { ...log, date: 'today' }), false);
    assert.equal(await valid('nutritionLogs', { ...log, grams: 0 }), false);
    assert.equal(await valid('nutritionLogs', { ...log, nutrients: { calories: '200' } }), false);

    const cf = {
      id: 'cf-1', name: 'Protein Shake', servingLabel: '1 scoop', servingGrams: 32,
      nutrientsPer100g: { calories: 400, proteinG: 78 }, createdAt: 'x', updatedAt: 'x',
    };
    assert.equal(await valid('customFoods', cf), true);
    assert.equal(await valid('customFoods', { ...cf, name: ' ' }), false);
    assert.equal(await valid('customFoods', { ...cf, servingGrams: -5 }), false);
    assert.equal(await valid('customFoods', { ...cf, nutrientsPer100g: { calories: 'lots' } }), false);
  } finally {
    await db.close();
  }
});
