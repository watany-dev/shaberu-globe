// Pass the unmodified Natural Earth 5.1.2 Admin 0 Countries GeoJSON (see README).
import { readFileSync, writeFileSync } from 'node:fs';
import { geoArea } from 'd3-geo';
import { topology } from 'topojson-server';
import { feature, quantize } from 'topojson-client';
import { presimplify, simplify, sphericalTriangleArea } from 'topojson-simplify';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const write = (name, data) => writeFileSync(new URL(`../src/data/${name}.json`, import.meta.url), JSON.stringify(data) + '\n');
const rows = read('countries.tsv').trim().split('\n').filter(s => !s.startsWith('#')).map(s => s.split('\t'));
const labels = new Map(rows.map(([id, name, capital]) => [id, { name, capital: capital === '-' ? null : capital }]));
if (!process.argv[2]) throw new Error('Usage: npm run data -- path/to/ne_50m_admin_0_countries.geojson');
const source = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const centreLabels = new Set('ABW AIA ALD ASM ATF BLM BMU COK CUW CYM FLK FRO GGY GRL GUM IOT IMN JEY MAF MNP MSR NCL NFK NIU NRU PCN PRI PYF SGS SHN SPM SXM TCA VGB VIR WLF'.split(' '));
const countries = {};
const features = source.features.map(({ geometry, properties: p }) => {
  const id = p.ADM0_A3;
  if (!labels.has(id) || countries[id]) throw new Error(`Missing or duplicated label: ${id}`);
  countries[id] = { ...labels.get(id), formalName: p.NAME_JA, flag: /^[A-Z]{2}$/.test(p.ISO_A2_EH) ? p.ISO_A2_EH : null,
    cityLabel: centreLabels.has(id) ? 'ちゅうしんの まち' : 'しゅと' };
  // D3 uses clockwise exterior rings for polygons smaller than a hemisphere.
  for (const coordinates of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
    if (geoArea({ type: 'Polygon', coordinates }) > 2 * Math.PI) coordinates.forEach(ring => ring.reverse());
  }
  return { type: 'Feature', id, properties: { color: +p.MAPCOLOR9 || 1 }, geometry };
}).sort((a, b) => a.id.localeCompare(b.id));
if (features.length !== labels.size || labels.size !== rows.length) throw new Error('Country/label coverage mismatch');
const raw = topology({ countries: { type: 'FeatureCollection', features } });
const weighted = presimplify(raw, sphericalTriangleArea);
// Keep the detail of microstates and small island regions; never simplify them away.
for (const { id, arcs } of raw.objects.countries.geometries) {
  if (geoArea(features.find(f => f.id === id)) < 0.000005) {
    for (const arc of arcs.flat(Infinity)) weighted.arcs[arc < 0 ? ~arc : arc].forEach(point => { point[2] = Infinity; });
  }
}
const simplified = quantize(simplify(weighted, 6e-8), 1000001);
for (const country of feature(simplified, simplified.objects.countries).features) {
  const area = geoArea(country);
  if (!(area > 0 && area < 2 * Math.PI)) throw new Error(`Invalid geometry for ${country.id}: ${area}`);
}
write('world', simplified);
console.log(`world: ${features.length} regions, ${simplified.arcs.reduce((n, arc) => n + arc.length, 0)} vertices`);
write('countries', Object.fromEntries(features.map(({ id }) => [id, countries[id]])));
