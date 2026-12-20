const { tests } = await import('./patchwork.test.mjs');
let passed = 0;
for (const [name, test] of tests) {
  try { await test(); passed++; console.log(`PASS ${name}`); }
  catch (error) { console.error(`FAIL ${name}\n`, error); process.exitCode = 1; }
}
console.log(`${passed} passed${process.exitCode ? ', failures above' : ', 0 failures'}`);
