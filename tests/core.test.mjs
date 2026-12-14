import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const snapshot = JSON.parse(await readFile(new URL('../data/snapshot.json', import.meta.url)));
const current = snapshot.queries.land_events.rows;
const archive = snapshot.queries.unverified_leads.rows;
const core = await import('../src/core.mjs').catch(() => null);

test('weekly snapshot preserves 170 current events and 55 excluded archive rows', () => {
  assert.equal(current.length, 170);
  assert.equal(archive.length, 55);
  assert.equal(current.filter(r => r.period_group === '9月基准').length, 22);
  assert.equal(current.filter(r => r.period_group === '10月衔接').length, 50);
  assert.equal(current.filter(r => r.period_group === '11月续查').length, 78);
  assert.equal(current.filter(r => r.period_group === '12月续查').length, 20);
  assert.ok(current.slice(0, 62).every(r => r.transaction_price === null));
  assert.ok(current.filter(r => r.reference !== '2025Z00301' && !(r.reference === '沪告字[2026]第099号' && r.category === '交易结果公示') && !['挂牌出让公告','交易安排通知','二级市场转让结果公示'].includes(r.category)).every(r => r.event_start === null));
});

test('search combines Chinese query, period and district', () => {
  assert.ok(core, 'filter engine exists');
  const rows = core.filterRecords(current, {period_group:'9月基准', district:'浦东新区', q:'录播'});
  assert.ok(rows.length > 0);
  assert.ok(rows.every(r => r.period_group === '9月基准' && r.district === '浦东新区'));
  assert.equal(core.filterRecords(current, {q:'不存在的检索词'}).length, 0);
});

test('validation rejects independent government sources in the current ledger', () => {
  assert.ok(core, 'data validator exists');
  assert.doesNotThrow(() => core.validateRecords(current, archive));
  const invalid = structuredClone(current);
  invalid[0].source_url = 'https://www.shanghai.gov.cn/example';
  assert.throws(() => core.validateRecords(invalid, archive), /第一方/);
});

test('validation rejects duplicate event IDs and unlabelled archive rows', () => {
  assert.ok(core, 'data validator exists');
  assert.throws(() => core.validateRecords([...current,current[0]],archive), /重复/);
  const invalid = structuredClone(archive); invalid[0].archive_reason = null;
  assert.throws(() => core.validateRecords(current,invalid), /归档/);
});

test('HTML escapes untrusted titles and URL allowlist blocks scripts', () => {
  assert.ok(core, 'safe rendering utilities exist');
  assert.equal(core.escapeHTML('<script>"&'), '&lt;script&gt;&quot;&amp;');
  assert.equal(core.safeURL('javascript:alert(1)'), null);
  assert.equal(core.safeURL('https://biz.ghzyj.sh.gov.cn/shtdsc/'), 'https://biz.ghzyj.sh.gov.cn/shtdsc/');
});

test('invalid calendar dates fail instead of silently rolling into another month', () => {
  const invalid=structuredClone(current); invalid[0].publication_date='2026-02-31';
  assert.throws(()=>core.validateRecords(invalid,archive),/日期/);
});

test('event detail routes cannot collide between current and archived IDs', () => {
  const invalid=structuredClone(archive); invalid[0].id=current[0].id;
  assert.throws(()=>core.validateRecords(current,invalid),/重复/);
});

test('first-party market information keeps units and textual plot-ratio constraints', () => {
  const rows = current.filter(r => r.category === '推介地块市场信息');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(r => [r.area_value, r.area_unit, r.plot_ratio]), [[1.9, '公顷', '2.5'], [3.06, '公顷', '1.36']]);
  assert.ok(rows.every(r => r.facts.includes('具体内容以出让公告为准') && r.transaction_price === null && r.winner === null));
});

test('single-plot result prices, proposed price and multi-plot facts remain distinct', () => {
  const results = current.filter(r => r.category === '交易结果公示' && r.first_recorded === '2026-11-09');
  assert.equal(results.length, 4);
  assert.deepEqual(results.map(r => r.transaction_price), [null, 1514, 10363, 655]);
  const multiple = results.find(r => r.reference === '沪告字[2026]第086号');
  assert.equal(multiple.winner, null);
  assert.ok(['12139.0万元', '2877.0万元', '1123.0万元'].every(v => multiple.facts.includes(v)));
  const proposed = current.find(r => r.reference === '沪浦协示字（2026）第10号');
  assert.equal(proposed.proposed_price, 4547.7);
  assert.equal(proposed.transaction_price, null);
  assert.equal(proposed.event_end, '2026-11-11');
});

test('November transfer update retains the actual 2025 transaction date', () => {
  const [row] = core.filterRecords(current, {period_group:'11月续查', district:'嘉定区', q:'2025Z00301'});
  assert.ok(row);
  assert.equal(row.publication_date, '2026-11-09');
  assert.equal(row.event_start, '2025-05-21');
  assert.equal(row.transaction_price, 2961);
  assert.ok(row.stage.includes('非本期新成交'));
});

test('historical announcement preserves transfer area instead of substituting total area', () => {
  const row = current.find(r => r.reference === '沪告字[2026]第088号');
  assert.equal(row.area_value, 17808.6);
  assert.equal(row.area_unit, '平方米');
  assert.ok(row.facts.includes('土地总面积22280.90平方米'));
  assert.equal(row.starting_price, 7480);
  assert.equal(row.transaction_price, null);
});

test('November 16 additions keep results, agreements and contract observations separate', () => {
  const added=current.filter(r=>r.first_recorded==='2026-11-16');
  assert.equal(added.length,19);
  assert.ok(added.every(r=>r.verification_group==='官方正文' && r.event_start===null));
  assert.equal(added.filter(r=>r.category==='交易结果公示').length,8);
  const multi=added.find(r=>r.reference==='沪告字[2026]第094号');
  assert.equal(multi.transaction_price,null);
  assert.ok(['8020.0万元','12804.0万元','743.0万元'].every(v=>multi.facts.includes(v)));
  const supplementary=added.find(r=>r.reference==='沪浦协示字（2026）第11号');
  assert.equal(supplementary.proposed_price,1547);
  assert.equal(supplementary.transaction_price,null);
  assert.ok(supplementary.facts.includes('增加地下建筑面积'));
  const hotel=added.find(r=>r.reference==='沪浦协信示字（2026）第7号');
  assert.equal(hotel.proposed_price,null);
  assert.equal(hotel.event_end,'2026-12-01');
  assert.ok(hotel.facts.includes('落款为11月11日'));
  assert.equal(added.filter(r=>r.category==='全生命周期市场信息').length,7);
  assert.equal(current.filter(r=>r.reference==='2025Z00301').length,1);
});

test('November 23 keeps preview, older evidence and stable upgraded IDs distinct', () => {
  const added=current.filter(r=>r.first_recorded==='2026-11-23');
  const preview=added.find(r=>r.category==='住宅用地清单与出让预告');
  const indexed=added.filter(r=>r.verification_group==='官方索引/搜索');
  assert.equal(added.length,16);
  assert.equal(indexed.length,13);
  assert.deepEqual(added.filter(r=>r.checked_at==='2026-11-30').map(r=>r.id).sort(),['SHLAND-3318f70ee745','SHLAND-bca23dd11f84']);
  assert.deepEqual([preview.area_value, preview.area_unit, preview.plot_ratio], [5.73, '公顷', '1.7']);
  assert.equal(indexed.filter(r=>r.category==='市场观察信息发布').length,8);
  assert.equal(indexed.filter(r=>r.category==='交易结果公示（索引）').length,2);
  assert.ok(indexed.every(r=>r.area_value===null && r.starting_price===null && r.transaction_price===null && r.winner===null && r.land_use===null));
});


test('November 30 separates proposals, schedules and actual result notices', () => {
  const added=current.filter(r=>r.first_recorded==='2026-11-30');
  assert.equal(added.length,29);
  assert.ok(added.every(r=>r.verification_group==='官方正文'));
  const results=added.filter(r=>r.category==='交易结果公示');
  assert.equal(results.length,3);
  assert.equal(results.flatMap(r=>r.facts.match(/2026[0-9]{5}：/g)).length,7);
  assert.ok(results.every(r=>r.transaction_price===null && r.event_start===null));
  const schedule=added.find(r=>r.reference==='沪告字[2026]第099号');
  assert.equal(schedule.event_start,'2026-11-30');
  assert.equal(schedule.transaction_price,null);
  const listing=added.find(r=>r.reference==='沪告字[2026]第104号');
  assert.equal(listing.event_start,'2026-12-29');
  assert.equal(listing.starting_price,null);
  assert.ok(['184415万元','255078万元'].every(v=>listing.facts.includes(v)));
  const qingpu=added.find(r=>r.reference==='202610201');
  assert.equal(qingpu.starting_price,249005);
  assert.equal(qingpu.transaction_price,null);
  const packageNotice=current.find(r=>r.id==='SHLAND-3318f70ee745');
  assert.ok(packageNotice.facts.includes('起始价233200万元均属组合'));
  assert.equal(packageNotice.starting_price,null);
  assert.ok(added.filter(r=>r.proposed_price!=null).every(r=>r.transaction_price===null && r.winner===null));
});


test('December 7 closes the 099 result separately from the schedule and preserves verified fields', () => {
  const added = current.filter(r => r.first_recorded === '2026-12-07');
  assert.equal(added.length, 16);
  const result = added.find(r => r.category === '交易结果公示' && r.reference === '沪告字[2026]第099号');
  assert.equal(result.event_start, '2026-11-30');
  assert.equal(result.transaction_price, null);
  assert.ok(['331514万元', '165493万元', '497007万元'].every(v => result.facts.includes(v)));
  const [c] = core.filterRecords(added, {period_group:'12月续查', district:'浦东新区', q:'202611201'});
  assert.equal(c.area_value, 8646.7);
  assert.equal(c.starting_price, 1167);
  assert.equal(c.transaction_price, null);
  assert.ok(c.facts.includes('20年'));
  const transfer = added.find(r => r.reference === '沪转告字（2026）第5号');
  assert.equal(transfer.proposed_price, 297);
  assert.equal(transfer.transaction_price, null);
  assert.ok(transfer.facts.includes('3297万元'));
  assert.equal(current.find(r => r.id === 'SHLAND-98dc868a3d2d').plot_ratio, '3.0');
  assert.ok(added.filter(r => r.verification_group !== '官方正文').every(r =>
    [r.area_value, r.starting_price, r.transaction_price, r.proposed_price, r.winner].every(x => x === null)));
  const coverage = snapshot.queries.source_coverage.rows;
  assert.equal(coverage.slice(0, 17).reduce((sum, r) => sum + r.count, 0), current.length);
});

test('December 14 distinguishes planned listings, proposed agreements and secondary results', () => {
  const added = current.filter(r => r.first_recorded === '2026-12-14');
  assert.equal(added.length, 7);
  assert.ok(added.every(r => r.verification_group === '官方正文'));
  const listings = added.filter(r => r.category === '挂牌出让公告');
  assert.equal(listings.length, 3);
  const multi = listings.find(r => r.reference === '沪告字[2026]第113号');
  assert.equal(multi.starting_price, null);
  assert.equal(multi.area_value, null);
  assert.match(multi.facts, /202611301.*1106万元.*202611302.*882万元/);
  assert.deepEqual(listings.slice(1).map(r => r.starting_price), [4035,12672]);
  assert.ok(listings.every(r => r.transaction_price === null));
  const agreements = added.filter(r => r.category === '协议出让公示');
  assert.deepEqual(agreements.map(r => r.proposed_price), [129986,0,119408]);
  assert.ok(agreements.every(r => r.transaction_price === null && r.winner.endsWith('（拟）')));
  const transfer = added.find(r => r.category === '二级市场转让结果公示');
  assert.equal(transfer.transaction_price, 297);
  assert.equal(transfer.proposed_price, null);
  assert.match(transfer.facts,/资产总价3297万元/);
  assert.ok(current.some(r => r.id === 'SHLAND-5a3de635d582' && r.transaction_price === null && r.proposed_price === 297));
});
