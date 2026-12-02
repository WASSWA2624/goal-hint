import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutSlipShareImages, slipShareImageRules, wrapSlipShareImageText } from '../src/domain/slip-share-image.ts';

const selection = {
  fixtureId: '00000000-0000-4000-8000-000000000001', kickoffAt: Date.parse('2026-10-29T15:30:00Z'),
  homeTeam: { id: 'home', name: 'Arsenal', logoUrl: null }, awayTeam: { id: 'away', name: 'Chelsea', logoUrl: null },
  competition: { id: 'league', name: 'Premier League', country: 'England', logoUrl: null },
  family: 'match-result', selection: 'home-win', probability: 0.762, odds: '1.72', oddsBasis: 'bookmaker',
};
const shared = {
  id: 'a'.repeat(32), url: `https://goalhint.com/s/${'a'.repeat(32)}`, createdAt: '2026-10-29T10:00:00.000Z',
  slip: { id: 'original-slip', selections: [selection], totalOdds: '1.72', oddsBasis: 'bookmaker', averageProbability: 0.762 },
};
// Font-role-aware deterministic metrics make pagination independent of host font installation.
const measure = (value, font) => Array.from(value).length * (font === 'teams' ? 19 : font === 'total' ? 30 : 15);

test('a normal slip becomes one complete branded image with its immutable ID and links', () => {
  const [page] = layoutSlipShareImages(shared, 'en', measure);
  assert.equal(page.pageCount, 1);
  assert.equal(page.reference, shared.id);
  assert.equal(page.width, 1080);
  assert.ok(page.height <= slipShareImageRules.maximumHeight);
  assert.equal(page.rows.length, 1);
  assert.equal(page.rows[0].teams.join(' '), 'Arsenal vs Chelsea');
  assert.equal(page.rows[0].pick.join(' '), 'Match results: 1');
  assert.match(page.rows[0].metadata.join(' '), /EAT/u);
  assert.equal(page.rows[0].odds, '1.72');
  assert.deepEqual(page.totalOdds, ['1.72']);
  assert.match(page.footer.join(' '), /Created with Goal Hint · goalhint.com/u);
  assert.ok(page.footer.join('').includes(shared.url));
});

test('share artwork uses compact picks and the original goal line and probability for all named markets', () => {
  const cases = [
    ['match-result', 'home-win', 'Match results: 1'],
    ['match-result', 'draw', 'Match results: X'],
    ['match-result', 'away-win', 'Match results: 2'],
    ['double-chance', 'home-or-draw', 'Double chance: 1X'],
    ['double-chance', 'away-or-draw', 'Double chance: X2'],
    ['double-chance', 'home-or-away', 'Double chance: 12'],
    ['total-goals', 'over-4.5', 'Match goals: O 4.5'],
    ['total-goals', 'under-5.5', 'Match goals: U 5.5'],
    ['both-teams-to-score', 'yes', 'BTTS: Yes'],
    ['both-teams-to-score', 'no', 'BTTS: No'],
    ['team-goals', 'home-over-2.5', 'Home team goals: O 2.5'],
    ['team-goals', 'away-under-3.5', 'Away team goals: U 3.5'],
    ['team-goals', 'away-under-1.5', 'Away team goals: U 1.5'],
  ];
  const selections = cases.map(([family, pick], index) => ({ ...selection, fixtureId: `display-${index + 1}`, family, selection: pick }));
  const rows = layoutSlipShareImages({ ...shared, slip: { ...shared.slip, selections } }, 'en', measure).flatMap(page => page.rows);
  assert.deepEqual(rows.map(row => row.pick.join(' ')), cases.map(([, , label]) => label));
  assert.ok(rows.every(row => row.probability === '76.2%' && row.odds === '1.72'));
});

test('the maximum 800 selections paginate without loss, duplication, or an oversized canvas', () => {
  const selections = Array.from({ length: 800 }, (_, i) => ({ ...selection, fixtureId: `fixture-${i}` }));
  const pages = layoutSlipShareImages({ ...shared, slip: { ...shared.slip, selections } }, 'en', measure);
  assert.ok(pages.length >= 25);
  assert.deepEqual(pages.flatMap(page => page.rows.map(row => row.fixtureId)), selections.map(item => item.fixtureId));
  assert.deepEqual(pages.flatMap(page => page.rows.map(row => row.selectionIndex)), Array.from({ length: 800 }, (_, i) => i));
  for (const [index, page] of pages.entries()) {
    assert.equal(page.index, index);
    assert.equal(page.pageCount, pages.length);
    assert.equal(page.selectionCount, 800);
    assert.ok(page.height <= slipShareImageRules.maximumHeight);
    assert.ok(page.rows.length <= slipShareImageRules.maximumRowsPerImage);
    assert.ok(page.rows.every(row => row.top + row.height < page.footerTop));
    assert.match(page.footer.join('\n'), /goalhint.com\/s\//u);
  }
});

test('long international names wrap in full without silently shortening a selection', () => {
  const home = 'Borussia Mönchengladbach '.repeat(20).trim();
  const away = 'クラブ⚽👨‍👩‍👧‍👦'.repeat(25);
  const input = { ...shared, slip: { ...shared.slip, selections: [{ ...selection, homeTeam: { ...selection.homeTeam, name: home }, awayTeam: { ...selection.awayTeam, name: away } }] } };
  const page = layoutSlipShareImages(input, 'en', measure)[0];
  assert.equal(page.rows[0].teams.join('').replaceAll(' ', ''), `${home} vs ${away}`.replaceAll(' ', ''));
  assert.ok(page.height <= slipShareImageRules.maximumHeight);
});

test('measured long rows force a page break before the maximum canvas height', () => {
  const name = 'International Club Qualification '.repeat(16).trim();
  const selections = Array.from({ length: 25 }, (_, index) => ({ ...selection, fixtureId: `long-${index}`,
    homeTeam: { ...selection.homeTeam, name }, awayTeam: { ...selection.awayTeam, name } }));
  const pages = layoutSlipShareImages({ ...shared, slip: { ...shared.slip, selections } }, 'en', measure);
  assert.ok(pages.length > 1);
  assert.deepEqual(pages.flatMap(page => page.rows.map(row => row.fixtureId)), selections.map(item => item.fixtureId));
  assert.ok(pages.every(page => page.height <= slipShareImageRules.maximumHeight));
  assert.ok(pages.every(page => page.rows.length < slipShareImageRules.maximumRowsPerImage));
});

test('wrapping respects grapheme boundaries and retains full long URLs', () => {
  const family = '👨‍👩‍👧‍👦';
  assert.deepEqual(wrapSlipShareImageText(family.repeat(3), 1, text => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length), [family, family, family]);
  const url = `https://goalhint.com/s/${'b'.repeat(200)}`;
  const lines = wrapSlipShareImageText(url, 70, text => text.length);
  assert.equal(lines.join(''), url);
  assert.ok(lines.every(line => line.length <= 70));
});

test('invalid empty slips, dates, and unrenderable characters fail rather than return partial exports', () => {
  assert.throws(() => layoutSlipShareImages({ ...shared, slip: { ...shared.slip, selections: [] } }, 'en', measure), RangeError);
  assert.throws(() => layoutSlipShareImages({ ...shared, createdAt: 'invalid' }, 'en', measure), RangeError);
  assert.throws(() => wrapSlipShareImageText('A', 1, () => 2), RangeError);
});

test('branded export metadata retains eight-digit references, numbered teams, per-selection probability and observed outcomes', () => {
  const [page]=layoutSlipShareImages({...shared,number:'00000042',status:'won',capturedAt:shared.createdAt,
    contacts:['Support: +256700000082'],selectionOutcomes:{[selection.fixtureId]:'correct'}},'en',measure);
  assert.equal(page.reference,'00000042'); assert.equal(page.statusLabel,'Won');
  const row=page.rows[0]; assert.equal(row.numberLabel,'MATCH 01');
  assert.match(row.metadata.join(' '),/Won$/);
  assert.equal(row.home.join(' '),'Arsenal'); assert.equal(row.away.join(' '),'Chelsea');
  assert.equal(row.probability,'76.2%'); assert.equal(row.outcome,'correct');
  assert.match(page.footer.join(' '),/Status as of/); assert.match(page.footer.join(' '),/Support:/);
  assert.equal(page.averageProbability,'76.2%');
});

test('export progress distinguishes confirmed upcoming matches from unresolved results and retains league badges',()=>{
  const input={...shared,slip:{...shared.slip,selections:[{...selection,competition:{...selection.competition,logoUrl:'https://media.api-sports.io/football/leagues/39.png'}}]}};
  assert.equal(layoutSlipShareImages({...input,status:'not-started'},'en',measure)[0].statusLabel,'Upcoming');
  const [page]=layoutSlipShareImages(input,'en',measure);
  assert.equal(page.statusLabel,'Awaiting results');
  assert.equal(page.rows[0].competitionLogo,input.slip.selections[0].competition.logoUrl);
});

test('observed scores replace VS while reserving space for both full team names',()=>{
  const score={home:12,away:10};
  const [page]=layoutSlipShareImages({...shared,selectionScores:{[selection.fixtureId]:score}},'en',measure);
  assert.equal(page.rows[0].centerLabel,'12 – 10');
  assert.ok(page.rows[0].centerWidth>=slipShareImageRules.versusGap);
  assert.equal(layoutSlipShareImages(shared,'en',measure)[0].rows[0].centerLabel,'VS');
});
