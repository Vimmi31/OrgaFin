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
      normCustom, normCfg, isIncome, calc, clean, importData,
      cleanLeisure, calcLeisure,
      countCatUsage, reassignCatLines, parseVal, getCatList,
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
  assert.equal(S.leisure.months['2026-12'].budget, 350);
  assert.equal(S.leisure.months['2026-12'].entries.length, 1);
});
