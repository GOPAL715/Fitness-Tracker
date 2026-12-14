'use strict';

/**
 * Deterministic FitTrack food-catalog expansion generator (V35).
 *
 * V9 shipped a curated 200-food slice of the pinned USDA SR Legacy artifact.
 * This generator reuses the SAME artifact, checksums, filters, brand rules,
 * dedup rules and UUIDv5 identity, then:
 *
 *   1. takes every record that passed those rules (the full validated pool),
 *   2. backfills the five V33 micronutrient columns on the 200 foods V9 already
 *      seeded, and
 *   3. inserts every remaining validated food with its real macro and
 *      micronutrient values.
 *
 * Nothing is sampled, scored or invented. A micronutrient that the source does
 * not report stays NULL, which the UI renders as "not recorded" - never zero.
 *
 * Determinism contract:
 *   same ZIP sha256 + same generator version + same config => byte-identical V35
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { v5: uuidv5 } = require('./uuidv5.cjs');
const C = require('./config.cjs');
const G = require('./generator.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const MIGRATION_DIR = path.join(ROOT, 'backend', 'src', 'main', 'resources', 'db', 'migration');
const V35_PATH = path.join(MIGRATION_DIR, 'V35__expand_food_catalog.sql');
const OUT_DIR = path.join(__dirname, 'out');
const CATALOG_JSON = path.join(OUT_DIR, 'catalog.json');

function sqlLiteral(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

function sqlNumericOrNull(s) {
  return s === null || s === undefined ? 'NULL' : String(s);
}

/** Verify the micronutrient rows declare the ids, units and nbrs we join on. */
function validateMicronutrientDefinitions(nutrientRows) {
  const byId = new Map(nutrientRows.map((r) => [r.id, r]));
  for (const n of C.MICRONUTRIENTS) {
    const row = byId.get(n.id);
    if (!row) {
      throw new Error(`MICRONUTRIENT DEFINITION MISSING: id=${n.id} (${n.name}) not in nutrient.csv`);
    }
    if (row.unit_name !== n.unit) {
      throw new Error(`MICRONUTRIENT UNIT MISMATCH: id=${n.id} expected ${n.unit}, found ${row.unit_name}`);
    }
    if (row.nutrient_nbr !== n.nutrientNbr) {
      throw new Error(`MICRONUTRIENT NBR MISMATCH: id=${n.id} expected ${n.nutrientNbr}, found ${row.nutrient_nbr}`);
    }
  }
}

/**
 * Read the five micronutrients per food. Absent, `<`-threshold, non-numeric and
 * negative source values all produce NULL. They are never zero-filled and never
 * treated as a reason to drop the food.
 */
function loadMicronutrients(extractDir) {
  const files = G.loadInputs(extractDir);
  const nutrientRows = G.readCsv(files['nutrient.csv']);
  validateMicronutrientDefinitions(nutrientRows);

  const wanted = new Set(C.MICRONUTRIENTS.map((n) => n.id));
  const byFood = new Map();
  const invalid = {};
  for (const r of G.readCsv(files['food_nutrient.csv'])) {
    if (!wanted.has(r.nutrient_id)) continue;
    if (!byFood.has(r.fdc_id)) byFood.set(r.fdc_id, new Map());
    const res = G.validateAmount(r.amount);
    if (res.ok) {
      byFood.get(r.fdc_id).set(r.nutrient_id, res.value);
    } else {
      byFood.get(r.fdc_id).set(r.nutrient_id, null);
      invalid[res.reason] = (invalid[res.reason] || 0) + 1;
    }
  }
  return { byFood, invalid };
}

function microValuesFor(microsByFood, fdcId) {
  const have = microsByFood.get(fdcId);
  const values = {};
  for (const m of C.MICRONUTRIENTS) {
    const v = have ? have.get(m.id) : undefined;
    values[m.column] = v === undefined ? null : v;
  }
  return values;
}

/**
 * The 200 rows V9 seeded are re-derived with the shipped selection algorithm and
 * cross-checked against out/catalog.json. A mismatch means the expansion would
 * either duplicate or skip catalog rows, so generation aborts instead.
 */
function existingCatalogIds(winners) {
  const { selected } = G.selectCatalog(winners);
  const derived = new Set(selected.map((r) => r.fdcId));
  if (!fs.existsSync(CATALOG_JSON)) {
    throw new Error(`Missing ${path.relative(ROOT, CATALOG_JSON)}; run generator.cjs first.`);
  }
  const shipped = JSON.parse(fs.readFileSync(CATALOG_JSON, 'utf8'));
  const shippedIds = new Set(shipped.records.map((r) => String(r.fdc_id)));
  if (derived.size !== shippedIds.size) {
    throw new Error(`V9 selection drifted: derived ${derived.size}, shipped ${shippedIds.size}. Refusing to emit.`);
  }
  for (const id of shippedIds) {
    if (!derived.has(id)) {
      throw new Error(`V9 selection drifted: fdc ${id} shipped but not derived. Refusing to emit.`);
    }
  }
  return shippedIds;
}

function buildV35(existing, added, microCoverage) {
  const L = [];
  L.push('-- Phase 3 (food at scale): expand the global catalog to the full validated');
  L.push('-- USDA SR Legacy pool and backfill the V33 micronutrient columns.');
  L.push('--');
  L.push('-- Source');
  L.push(`--   Dataset          : ${C.SOURCE.dataset} (${C.SOURCE.dataType})`);
  L.push(`--   Publisher        : ${C.SOURCE.publisher}`);
  L.push(`--   Release          : ${C.SOURCE.release}`);
  L.push(`--   URL              : ${C.SOURCE.url}`);
  L.push(`--   ZIP SHA-256      : ${C.SOURCE.zipSha256}`);
  L.push('--');
  L.push('-- Generators and rules. Versioned: changing any of them requires a NEW migration.');
  L.push(`--   Expansion        : ${C.EXPANSION_VERSION}`);
  L.push(`--   Generator        : ${C.GENERATOR_VERSION}`);
  L.push(`--   Category mapping : ${C.CATEGORY_MAPPING_VERSION}`);
  L.push(`--   Brand filter     : ${C.BRAND_FILTER_VERSION}`);
  L.push(`--   Micronutrients   : ${C.MICRONUTRIENT_MAPPING_VERSION}`);
  L.push(`--   UUID namespace   : ${C.FITTRACK_FOOD_CATALOG_NAMESPACE} (RFC 4122 DNS namespace)`);
  L.push("--   UUID formula     : UUIDv5(namespace, 'fdc:<numeric fdc id>')");
  L.push('--');
  L.push('-- What this migration does');
  L.push(`--   existing V9 rows backfilled : ${existing.length}`);
  L.push(`--   new catalog rows inserted   : ${added.length}`);
  L.push(`--   total validated catalog     : ${existing.length + added.length}`);
  L.push('--');
  L.push('-- Nutrition basis');
  L.push('--   Macros and micronutrients are PER 100 GRAMS, copied verbatim from');
  L.push('--   food_nutrient.amount. No unit conversion and no rounding is applied;');
  L.push('--   NutritionCalculator scales by grams/100 at scale 2 HALF_UP.');
  L.push('--   serving_size and serving_unit remain DISPLAY METADATA ONLY.');
  L.push('--');
  L.push('-- Micronutrient honesty');
  L.push('--   V33 columns are nullable on purpose. A food whose source record has no');
  L.push('--   value for vitamin C, calcium, iron, potassium or vitamin A RAE keeps NULL.');
  L.push('--   Missing data is never zero-filled or imputed, and it is not a rejection.');
  L.push(`--   Recorded coverage: ${C.MICRONUTRIENTS.map((m) => `${m.column} ${microCoverage[m.column]}`).join(', ')}`);
  L.push('--');
  L.push('-- Attribution (voluntary; this source is public domain, not CC-BY)');
  L.push(`--   ${C.SOURCE.dataset}, ${C.SOURCE.dataType}, ${C.SOURCE.release}.`);
  L.push('--   See docs/food-catalog.md for provenance, checksums and the licensing caveat.');
  L.push('');

  const backfilled = existing.filter((r) => C.MICRONUTRIENTS.some((m) => r.micros[m.column] !== null));

  if (backfilled.length > 0) {
    L.push('-- Backfill micronutrients on the catalog rows seeded by V9.');
    L.push('UPDATE foods AS f SET');
    L.push(C.MICRONUTRIENTS.map((m) => `  ${m.column} = v.${m.column}`).join(',\n'));
    L.push('FROM (VALUES');
    const updateRows = backfilled.map((r) => {
      const cells = [
        sqlLiteral(uuidv5(C.FITTRACK_FOOD_CATALOG_NAMESPACE, `fdc:${r.fdcIdNum}`)),
        ...C.MICRONUTRIENTS.map((m) => sqlNumericOrNull(r.micros[m.column])),
      ];
      return `  (${cells.join(',')})`;
    });
    L.push(updateRows.join(',\n'));
    L.push(`) AS v(id, ${C.MICRONUTRIENTS.map((m) => m.column).join(', ')})`);
    L.push('WHERE f.id = v.id::uuid AND f.user_id IS NULL;');
    L.push('');
  }

  const ordered = [...added].sort((a, b) => a.fdcIdNum - b.fdcIdNum);
  if (ordered.length > 0) {
    L.push('-- Insert every remaining validated food with its real values.');
    L.push('INSERT INTO foods (id,name,category,serving_size,serving_unit,calories,protein_g,carbs_g,fat_g,fiber_g,sugar_g,sodium_mg,vitamin_c_mg,calcium_mg,iron_mg,potassium_mg,vitamin_a_ug,source) VALUES');
    const rows = ordered.map((r) => {
      const id = uuidv5(C.FITTRACK_FOOD_CATALOG_NAMESPACE, `fdc:${r.fdcIdNum}`);
      const cells = [
        sqlLiteral(id),
        sqlLiteral(r.name),
        sqlLiteral(r.category),
        sqlNumericOrNull(r.servingSize),
        r.servingUnit === null ? 'NULL' : sqlLiteral(r.servingUnit),
        ...C.NUTRIENTS.map((n) => r.values[n.column]),
        ...C.MICRONUTRIENTS.map((m) => sqlNumericOrNull(r.micros[m.column])),
        sqlLiteral(C.SOURCE_COLUMN_PREFIX + r.fdcId),
      ];
      return `  (${cells.join(',')})`;
    });
    L.push(rows.join(',\n') + ';');
    L.push('');
  }

  return L.join('\n');
}

function main() {
  const extractDir = process.argv[2];
  if (!extractDir) {
    process.stderr.write('Usage: node expand.cjs <extracted-zip-directory>\n');
    process.exit(2);
  }
  const log = (s) => process.stdout.write(s + '\n');

  log('FitTrack food catalog expansion');
  log(`  expansion version : ${C.EXPANSION_VERSION}`);
  log(`  generator version : ${C.GENERATOR_VERSION}`);

  const src = G.loadSource(extractDir);
  log('  input checksums   : VERIFIED (7 files)');

  const { byFood: microsByFood, invalid: invalidMicros } = loadMicronutrients(extractDir);
  log('  micronutrient ids : VERIFIED (5 ids, units, nbrs)');

  const { accepted } = G.filterAndValidate(src);
  const { winners } = G.deduplicate(accepted, []);
  log(`  validated pool    : ${winners.length}`);

  const existingIds = existingCatalogIds(winners);
  const existing = winners
    .filter((r) => existingIds.has(r.fdcId))
    .map((r) => ({ ...r, micros: microValuesFor(microsByFood, r.fdcId) }));
  const added = winners
    .filter((r) => !existingIds.has(r.fdcId))
    .map((r) => ({ ...r, micros: microValuesFor(microsByFood, r.fdcId) }));

  if (existing.length !== existingIds.size) {
    throw new Error(`Existing row mismatch: ${existing.length} != ${existingIds.size}. Refusing to emit.`);
  }
  if (added.length === 0) {
    throw new Error('Expansion pool is empty; nothing to emit.');
  }

  const microCoverage = {};
  for (const m of C.MICRONUTRIENTS) {
    microCoverage[m.column] = [...existing, ...added].filter((r) => r.micros[m.column] !== null).length;
  }

  const sql = buildV35(existing, added, microCoverage);
  fs.mkdirSync(MIGRATION_DIR, { recursive: true });
  fs.writeFileSync(V35_PATH, sql, 'utf8');

  const byCategory = {};
  for (const r of [...existing, ...added]) byCategory[r.category] = (byCategory[r.category] || 0) + 1;

  const summary = {
    expansion_version: C.EXPANSION_VERSION,
    generator_version: C.GENERATOR_VERSION,
    micronutrient_mapping_version: C.MICRONUTRIENT_MAPPING_VERSION,
    source: {
      dataset: C.SOURCE.dataset,
      data_type: C.SOURCE.dataType,
      release: C.SOURCE.release,
      zip_sha256: C.SOURCE.zipSha256,
    },
    counts: {
      validated_pool: winners.length,
      existing_backfilled: existing.length,
      inserted: added.length,
      total_catalog: existing.length + added.length,
      micronutrient_coverage: microCoverage,
      invalid_micronutrient_values_forced_null: invalidMicros,
      by_category: byCategory,
    },
    sql_sha256: crypto.createHash('sha256').update(sql, 'utf8').digest('hex').toUpperCase(),
  };

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'expansion.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  log(`  existing rows     : ${existing.length} (backfilled with recorded micronutrients)`);
  log(`  inserted rows     : ${added.length}`);
  log(`  total catalog     : ${existing.length + added.length}`);
  log('  micronutrient coverage:');
  for (const m of C.MICRONUTRIENTS) log(`    ${m.column.padEnd(16)} ${microCoverage[m.column]}`);
  log('');
  log(`  V35 written       : ${path.relative(ROOT, V35_PATH)}`);
  log(`  V35 SQL sha256    : ${summary.sql_sha256}`);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`\nEXPANSION FAILED: ${err.message}\n`);
    process.exit(1);
  }
}

module.exports = { buildV35, loadMicronutrients, microValuesFor, existingCatalogIds };
