import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function loadAppScript() {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, 'inline <script> block must exist in index.html');

  const elements = new Map<string, any>();
  const makeEl = (id = '') => ({
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    title: '',
    hidden: false,
    disabled: false,
    open: false,
    dataset: {},
    classList: {
      add() {},
      remove() {},
      toggle() {},
    },
    style: { setProperty() {} },
    addEventListener() {},
    setAttribute() {},
    removeAttribute() {},
    showModal() { this.open = true; },
    close() { this.open = false; },
    focus() {},
    click() {},
  });

  const store = new Map<string, string>();
  const sandbox: Record<string, any> = {
    console,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    Promise,
    Function,
    parseInt,
    parseFloat,
    isFinite,
    NaN,
    setTimeout: () => 0,
    clearTimeout: () => {},
    window: {},
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
    },
    document: {
      title: '',
      activeElement: { tagName: 'BODY' },
      documentElement: makeEl('html'),
      body: { appendChild() {} },
      getElementById: (id: string) => {
        if (!elements.has(id)) elements.set(id, makeEl(id));
        return elements.get(id);
      },
      querySelectorAll: () => [],
      addEventListener() {},
      createElement: () => makeEl('dyn'),
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(match[1], sandbox);
  vm.runInContext(
    `globalThis.__api = {
      normCustom, normLazTags, normCfg, isIncome, catRole, calc, clean, importData,
      cleanLeisure, calcLeisure, syncMainLazBudget,
      projectMonths, monthDelta, cleanGoals, goalEta, buildExcelXml,
      trimChartKeys, buildBudgetBars, buildCatSeries, buildPaidVsPending, buildInstallmentTimeline,
      countCatUsage, reassignCatLines, parseVal, getCatList, getLazTags,
      setFilter: (f) => { mFilter = f; },
      setCatFilter: (c) => { mCat = c; },
      visible, today,
      getState: () => ({ S, cfg }),
    };`,
    sandbox
  );
  return sandbox.__api;
}

test('normCustom sanitizes invalid IDs, skips reserved keys, and normalizes fields', () => {
  const api = loadAppScript();
  const res = api.normCustom([
    { id: 'in', name: 'Dup Base', color: '#111111', kind: 'in' },
    { id: 'sob', name: 'Reserved', color: '#111111', kind: 'out' },
    { id: 'bad id!', name: 'Spaces', color: '#111111', kind: 'out' },
    { id: 'c_saude', name: '  Saúde  ', color: '#06B6D4', kind: 'out' },
    { id: 'c_saude', name: 'Duplicate', color: '#000000', kind: 'out' },
    { id: 'c_free', name: 'Freelance', color: 'not-hex', kind: 'in' },
  ]);
  assert.equal(res.length, 2);
  assert.deepEqual({ ...res[0] }, { id: 'c_saude', name: 'Saúde', color: '#06B6D4', kind: 'out' });
  assert.equal(res[1].id, 'c_free');
  assert.equal(res[1].kind, 'in');
  assert.match(res[1].color, /^#[0-9a-fA-F]{6}$/);
});

test('normCfg strips budgets for income categories and preserves custom expense budgets', () => {
  const api = loadAppScript();
  const cfg = api.normCfg({
    custom: [
      { id: 'c_saude', name: 'Saúde', color: '#06B6D4', kind: 'out' },
      { id: 'c_free', name: 'Freelance', color: '#22C55E', kind: 'in' },
    ],
    budgets: {
      in: 5000,
      fix: 2000,
      c_saude: 500.5,
      c_free: 1000,
      c_unknown: 300,
    },
  });
  assert.deepEqual({ ...cfg.budgets }, { fix: 2000, c_saude: 500.5 });
});

test('calc counts custom income categories as entradas and custom expense categories as saídas', () => {
  const api = loadAppScript();
  const cfg = api.normCfg({
    custom: [
      { id: 'c_saude', name: 'Saúde', color: '#06B6D4', kind: 'out' },
      { id: 'c_free', name: 'Freelance', color: '#22C55E', kind: 'in' },
    ],
  });
  const state = {
    months: {
      '2026-12': {
        lines: [
          { id: '1', c: 'in', d: 'Salário', v: 3000, ok: true },
          { id: '2', c: 'c_free', d: 'Projeto', v: 1200, ok: false },
          { id: '3', c: 'fix', d: 'Aluguel', v: 1500, ok: true },
          { id: '4', c: 'c_saude', d: 'Farmácia', v: 150, ok: true },
        ],
      },
    },
  };
  const r = api.calc(state, cfg)['2026-12'];
  assert.equal(r.inc, 4200);
  assert.equal(r.incPaid, 3000);
  assert.equal(r.out, 1650);
  assert.equal(r.paid, 1650);
  assert.equal(r.sobra, 2550);
  assert.equal(r.caixa, 1350);
});

test('importData preserves custom categories and auto-registers orphaned category IDs', () => {
  const api = loadAppScript();
  const ok = api.importData({
    cfg: {
      custom: [{ id: 'c_transp', name: 'Transporte', color: '#F97316', kind: 'out' }],
      budgets: { c_transp: 400 },
    },
    months: {
      '2026-11': {
        lines: [
          { id: 'a', c: 'c_transp', d: 'Uber', v: 45, ok: true, rec: false },
          { id: 'b', c: 'c_legacy', d: 'Petshop', v: 120, ok: false, rec: false },
        ],
      },
    },
  });
  assert.equal(ok, true);
  const { S, cfg } = api.getState();
  assert.equal(S.months['2026-11'].lines.length, 2);
  assert.ok(cfg.custom.some((x: any) => x.id === 'c_transp' && x.name === 'Transporte'));
  assert.ok(cfg.custom.some((x: any) => x.id === 'c_legacy'));
  assert.equal(cfg.budgets.c_transp, 400);
});

test('countCatUsage and reassignCatLines move lines across all months', () => {
  const api = loadAppScript();
  const state = {
    months: {
      '2026-10': { lines: [{ id: '1', c: 'c_saude', d: 'Consulta', v: 200 }] },
      '2026-11': {
        lines: [
          { id: '2', c: 'c_saude', d: 'Exame', v: 90 },
          { id: '3', c: 'fix', d: 'Luz', v: 150 },
        ],
      },
    },
  };
  assert.equal(api.countCatUsage(state, 'c_saude'), 2);
  assert.equal(api.reassignCatLines(state, 'c_saude', 'fix'), 2);
  assert.equal(api.countCatUsage(state, 'c_saude'), 0);
  assert.equal(api.countCatUsage(state, 'fix'), 3);
});

test('visible filter urgentes returns only overdue or due-soon pending lines', () => {
  const api = loadAppScript();
  api.setCatFilter('todas');
  api.setFilter('urgentes');
  const t = api.today();
  const past = '2020-01-01';
  const farFuture = '2099-12-31';

  assert.equal(api.visible({ c: 'fix', ok: false, due: past }), true);
  assert.equal(api.visible({ c: 'fix', ok: false, due: t }), true);
  assert.equal(api.visible({ c: 'fix', ok: true, due: past }), false);
  assert.equal(api.visible({ c: 'fix', ok: false, due: farFuture }), false);
  assert.equal(api.visible({ c: 'fix', ok: false }), false);
});

test('parseVal handles Brazilian decimals and arithmetic expressions', () => {
  const api = loadAppScript();
  assert.equal(api.parseVal('50,90'), 50.9);
  assert.equal(api.parseVal('1.250,40'), 1250.4);
  assert.equal(api.parseVal('20+30*2'), 80);
  assert.ok(Number.isNaN(api.parseVal('abc')));
});

test('calcLeisure computes manual budget, extra inflows, rollover, useMain, and does not affect main calc()', () => {
  const api = loadAppScript();
  const state = {
    months: {
      '2026-11': { lines: [{ id: 'm1', c: 'in', d: 'Salário', v: 4000, ok: true }] },
      '2026-12': {
        lines: [
          { id: 'm2', c: 'in', d: 'Salário', v: 4000, ok: true },
          { id: 'm3', c: 'laz', d: 'Mesada lazer', v: 500, ok: true },
        ],
      },
    },
    leisure: {
      rollover: true,
      months: {
        '2026-11': {
          budget: 400,
          entries: [
            { id: 'l1', d: 'Cinema', v: 85, type: 'out', tag: 'cultura', date: '2026-11-10' },
            { id: 'l2', d: 'Cashback', v: 25, type: 'in', tag: 'outros', date: '2026-11-12' },
          ],
        },
        '2026-12': {
          useMain: true,
          entries: [
            { id: 'l3', d: 'Barzinho', v: 140, type: 'out', tag: 'comida', date: '2026-12-05' },
          ],
        },
      },
    },
  };

  const L = api.calcLeisure(state, '2027-01');
  assert.equal(L['2026-11'].avail, 425);
  assert.equal(L['2026-11'].spent, 85);
  assert.equal(L['2026-11'].sobra, 340);

  assert.equal(L['2026-12'].carry, 340);
  assert.equal(L['2026-12'].budget, 500);
  assert.equal(L['2026-12'].avail, 840);
  assert.equal(L['2026-12'].sobra, 700);
  assert.equal(L['2027-01'].carry, 700);

  // Turning rollover off resets carry-over to 0
  state.leisure.rollover = false;
  const Lno = api.calcLeisure(state, '2027-01');
  assert.equal(Lno['2026-12'].carry, 0);
  assert.equal(Lno['2026-12'].avail, 500);
  assert.equal(Lno['2026-12'].sobra, 360);

  // Main budget calc() ignores leisure wallet entries completely
  const mainR = api.calc(state);
  assert.equal(mainR['2026-11'].out, 0);
  assert.equal(mainR['2026-12'].out, 500);
});

test('importData handles legacy backups without leisure and restores backups with leisure', () => {
  const api = loadAppScript();
  assert.equal(api.importData({ months: { '2026-10': { lines: [] } } }), true);
  assert.equal(api.getState().S.leisure.rollover, true);
  assert.deepEqual({ ...api.getState().S.leisure.months }, {});

  assert.equal(
    api.importData({
      months: {},
      leisure: {
        rollover: false,
        months: {
          '2026-12': {
            budget: 350,
            entries: [{ id: 'e1', d: 'Steam', v: 99.9, type: 'out', tag: 'jogos', date: '2026-12-01' }],
          },
        },
      },
    }),
    true
  );
  const { S } = api.getState();
  assert.equal(S.leisure.rollover, false);
  assert.equal(S.leisure.deductMain, true);
  assert.equal(S.leisure.months['2026-12'].budget, 350);
  assert.equal(S.leisure.months['2026-12'].entries.length, 1);
});

test('syncMainLazBudget creates, updates without duplicating, and removes auto line while preserving manual lines', () => {
  const api = loadAppScript();
  const state: any = {
    months: {
      '2026-12': {
        lines: [
          { id: 'in1', c: 'in', d: 'Salário', v: 3000, ok: true },
          { id: 'man1', c: 'laz', d: 'Show avulso', v: 120, ok: false },
        ],
      },
    },
    leisure: {
      rollover: true,
      deductMain: true,
      months: {
        '2026-12': { budget: 400, entries: [{ id: 'e1', d: 'Cinema', v: 90, type: 'out', tag: 'cultura', date: '2026-12-03' }] },
      },
    },
  };

  api.syncMainLazBudget(state, '2026-12');
  const auto1 = state.months['2026-12'].lines.filter((l: any) => l.lazAuto);
  assert.equal(auto1.length, 1);
  assert.equal(auto1[0].v, 400);
  assert.equal(api.calc(state)['2026-12'].out, 520); // 120 manual + 400 verba (not +90 cinema)
  assert.equal(api.calc(state)['2026-12'].sobra, 2480);

  // Update budget in place (no duplicate)
  state.leisure.months['2026-12'].budget = 550;
  api.syncMainLazBudget(state, '2026-12');
  const auto2 = state.months['2026-12'].lines.filter((l: any) => l.lazAuto);
  assert.equal(auto2.length, 1);
  assert.equal(auto2[0].v, 550);

  // Turning deductMain off removes only the auto line
  state.leisure.deductMain = false;
  api.syncMainLazBudget(state, '2026-12');
  assert.equal(state.months['2026-12'].lines.filter((l: any) => l.lazAuto).length, 0);
  assert.equal(state.months['2026-12'].lines.some((l: any) => l.id === 'man1'), true);
});

test('catRole resolves base categories and custom category indicator roles', () => {
  const api = loadAppScript();
  const cfg = api.normCfg({
    custom: [
      { id: 'c_net', name: 'Internet', color: '#06B6D4', kind: 'out', role: 'fix' },
      { id: 'c_card', name: 'Cartão', color: '#3B82F6', kind: 'out', role: 'debt' },
      { id: 'c_inv', name: 'Tesouro', color: '#8B5CF6', kind: 'out', role: 'poup' },
      { id: 'c_pet', name: 'Pet', color: '#F97316', kind: 'out' },
      { id: 'c_free', name: 'Freela', color: '#10B981', kind: 'in', role: 'fix' },
    ],
  });
  assert.equal(api.catRole('fix', cfg), 'fix');
  assert.equal(api.catRole('debt', cfg), 'debt');
  assert.equal(api.catRole('poup', cfg), 'poup');
  assert.equal(api.catRole('laz', cfg), 'var');
  assert.equal(api.catRole('c_net', cfg), 'fix');
  assert.equal(api.catRole('c_card', cfg), 'debt');
  assert.equal(api.catRole('c_inv', cfg), 'poup');
  assert.equal(api.catRole('c_pet', cfg), 'var');
  assert.equal(api.catRole('c_free', cfg), 'in');
});

test('calcLeisure inherits autoBudget while respecting explicit 0 overrides', () => {
  const api = loadAppScript();
  const state: any = {
    months: { '2026-11': { lines: [] }, '2026-12': { lines: [] } },
    leisure: {
      rollover: false,
      deductMain: true,
      autoBudget: 400,
      months: {
        '2026-11': { entries: [{ id: 'e1', d: 'Café', v: 50, type: 'out', tag: 'comida', date: '2026-11-05' }] },
        '2026-12': { budget: 0, entries: [] },
      },
    },
  };
  const L = api.calcLeisure(state, '2027-01');
  assert.equal(L['2026-11'].budget, 400);
  assert.equal(L['2026-11'].isAuto, true);
  assert.equal(L['2026-11'].sobra, 350);
  assert.equal(L['2026-12'].budget, 0);
  assert.equal(L['2026-12'].isAuto, false);
  assert.equal(L['2027-01'].budget, 400);
  assert.equal(L['2027-01'].isAuto, true);
});

test('projectMonths simulates recurring lines, installment end limits, and autoBudget without mutating state', () => {
  const api = loadAppScript();
  const cfg = api.normCfg();
  const state: any = {
    months: {
      '2026-12': {
        lines: [
          { id: '1', c: 'in', d: 'Salário', v: 3000, ok: true, rec: true, rid: 'r_sal', ix: 1 },
          { id: '2', c: 'fix', d: 'Aluguel', v: 1000, ok: true, rec: true, rid: 'r_alu', ix: 1 },
          { id: '3', c: 'debt', d: 'Celular', v: 500, ok: true, rec: true, rid: 'r_cel', ix: 2, n: 3 },
          { id: '4', c: 'imp', d: 'Presente', v: 200, ok: true, rec: false },
        ],
      },
    },
    leisure: { rollover: true, deductMain: true, autoBudget: 300, months: {} },
  };
  const proj = api.projectMonths(state, cfg, '2026-12', 3);
  assert.equal(proj.length, 3);
  // 2026-12 sobra = 3000 - 1700 = 1300
  // 2027-01: sal 3000 - (alu 1000 + cel 500 [3/3] + lazAuto 300) = +1200 -> sobra 2500
  assert.equal(proj[0].k, '2027-01');
  assert.equal(proj[0].out, 1800);
  assert.equal(proj[0].net, 1200);
  assert.equal(proj[0].sobra, 2500);
  assert.equal(proj[0].ending.length, 1);
  // 2027-02: cel ended! sal 3000 - (alu 1000 + lazAuto 300) = +1700 -> sobra 4200
  assert.equal(proj[1].k, '2027-02');
  assert.equal(proj[1].out, 1300);
  assert.equal(proj[1].sobra, 4200);
  // State was NOT mutated
  assert.deepEqual(Object.keys(state.months), ['2026-12']);
});

test('monthDelta, cleanGoals, goalEta, and normLazTags behave as expected', () => {
  const api = loadAppScript();
  assert.equal(api.monthDelta(0, 0), null);
  assert.equal(api.monthDelta(200, 0).isNew, true);
  assert.equal(api.monthDelta(120, 100).pct, 20);
  assert.equal(api.monthDelta(75, 100).pct, -25);

  const goals = api.cleanGoals([
    { id: 'g1', name: 'Viagem', target: 2000, saved: 500, monthly: 250, color: '#06B6D4' },
    { id: 'bad', name: 'Zero', target: 0, saved: 10 },
  ]);
  assert.equal(goals.length, 1);
  const eta = api.goalEta(goals[0], '2026-12');
  assert.equal(eta.done, false);
  assert.equal(eta.months, 6);
  assert.match(eta.text, /~6 mês\(es\)/);

  const tags = api.normLazTags([{ id: 'cafe', name: 'Café', color: '#F97316' }]);
  assert.equal(tags.length, 2);
  assert.ok(tags.some((t: any) => t.id === 'outros'));
});

test('buildExcelXml generates valid 4-sheet SpreadsheetML with XML escaping and numeric values', () => {
  const api = loadAppScript();
  const cfg = api.normCfg({ lazTags: [{ id: 'cafe', name: 'Café & Chá', color: '#F97316' }] });
  const state: any = {
    months: {
      '2026-12': {
        lines: [
          { id: '1', c: 'in', d: 'Salário <Net>', v: 3500.5, ok: true, rec: true },
          { id: '2', c: 'fix', d: 'Luz & Água', v: 180.25, ok: false, rec: true },
        ],
      },
    },
    leisure: {
      rollover: true,
      deductMain: true,
      autoBudget: 300,
      months: {
        '2026-12': {
          budget: 300,
          entries: [{ id: 'l1', d: 'Cappuccino', v: 18.5, type: 'out', tag: 'cafe', date: '2026-12-08' }],
        },
      },
    },
    goals: [{ id: 'g1', name: 'Emergência', target: 10000, saved: 2500, monthly: 500, color: '#8B5CF6' }],
  };
  const xml: string = api.buildExcelXml(state, cfg);
  assert.ok(xml.includes('ss:Name="Resumo Mensal"'));
  assert.ok(xml.includes('ss:Name="Lançamentos"'));
  assert.ok(xml.includes('ss:Name="Carteira de Lazer"'));
  assert.ok(xml.includes('ss:Name="Metas e Reservas"'));
  assert.ok(xml.includes('Salário &lt;Net&gt;'));
  assert.ok(xml.includes('Luz &amp; Água'));
  assert.ok(xml.includes('Café &amp; Chá'));
  assert.ok(xml.includes('<Data ss:Type="Number">3500.5</Data>'));
  assert.ok(xml.includes('<FreezePanes/>'));
});

test('trimChartKeys trims leading empty months while preserving minKeep and full range when disabled', () => {
  const api = loadAppScript();
  const keys = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
  const has = (k: string) => k === '2026-11' || k === '2026-12';
  assert.deepEqual([...api.trimChartKeys(keys, has, true, 2)], ['2026-11', '2026-12']);
  assert.deepEqual([...api.trimChartKeys(keys, (k: string) => k === '2026-12', true, 2)], ['2026-11', '2026-12']);
  assert.deepEqual([...api.trimChartKeys(keys, has, false, 2)], keys);
  assert.deepEqual([...api.trimChartKeys(keys, () => false, true, 2)], keys);
});

test('buildBudgetBars and buildPaidVsPending compute statuses, paidOnly filtering, and splits', () => {
  const api = loadAppScript();
  const cfg = api.normCfg({ budgets: { fix: 1000, laz: 400, imp: 500 } });
  const lines = [
    { id: '1', c: 'fix', d: 'Aluguel', v: 1200, ok: true },
    { id: '2', c: 'laz', d: 'Saída', v: 340, ok: false },
    { id: '3', c: 'imp', d: 'Livro', v: 100, ok: true },
    { id: '4', c: 'imp', d: 'Teclado', v: 150, ok: false },
  ];
  const allBars = api.buildBudgetBars(lines, cfg, false);
  assert.equal(allBars[0].k, 'fix');
  assert.equal(allBars[0].status, 'over');
  assert.equal(allBars[0].diff, -200);
  assert.equal(allBars[1].k, 'laz');
  assert.equal(allBars[1].status, 'near');
  assert.equal(allBars[2].k, 'imp');
  assert.equal(allBars[2].status, 'ok');

  const paidBars = api.buildBudgetBars(lines, cfg, true);
  assert.equal(paidBars.find((x: any) => x.k === 'laz').spent, 0);
  assert.equal(paidBars.find((x: any) => x.k === 'imp').spent, 100);

  const pp = api.buildPaidVsPending(lines, cfg);
  assert.equal(pp[0].k, 'laz'); // highest pending (340) first
  assert.equal(pp[0].pctPaid, 0);
  const imp = pp.find((x: any) => x.k === 'imp');
  assert.equal(imp.paid, 100);
  assert.equal(imp.pending, 150);
  assert.equal(imp.pctPaid, 40);
  const fix = pp.find((x: any) => x.k === 'fix');
  assert.equal(fix.pctPaid, 100);
});

test('buildCatSeries computes monthly values and active-month average', () => {
  const api = loadAppScript();
  const state = {
    months: {
      '2026-10': { lines: [{ c: 'laz', v: 0, ok: true }] },
      '2026-11': { lines: [{ c: 'laz', v: 300, ok: true }] },
      '2026-12': { lines: [{ c: 'laz', v: 200, ok: true }, { c: 'laz', v: 100, ok: false }] },
    },
  };
  const keys = ['2026-10', '2026-11', '2026-12'];
  const all = api.buildCatSeries(state, 'laz', keys, false);
  assert.equal(all.total, 600);
  assert.equal(all.activeCount, 2);
  assert.equal(all.avg, 300);

  const paid = api.buildCatSeries(state, 'laz', keys, true);
  assert.equal(paid.total, 500);
  assert.equal(paid.avg, 250);
});

test('buildInstallmentTimeline tracks monthly burden, ending items, and relief', () => {
  const api = loadAppScript();
  const parcs = [
    { d: 'Notebook', v: 400, rec: true, ix: 3, n: 4 }, // ends in +1 (2027-01)
    { d: 'Curso', v: 200, rec: true, ix: 2, n: 2 },    // ends in +0 (2026-12)
  ];
  const tl = api.buildInstallmentTimeline(parcs, '2026-12', 12);
  assert.equal(tl.length, 3); // 2026-12, 2027-01, 2027-02 (drop to 0)
  assert.equal(tl[0].total, 600);
  assert.deepEqual([...tl[0].ending], ['Curso']);
  assert.equal(tl[1].total, 400);
  assert.equal(tl[1].relief, 200);
  assert.deepEqual([...tl[1].ending], ['Notebook']);
  assert.equal(tl[2].total, 0);
  assert.equal(tl[2].relief, 400);
});


