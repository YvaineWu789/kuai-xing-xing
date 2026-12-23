const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'src', 'logic.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const logic = {};
vm.runInNewContext(compiled, { exports: logic, Math, Date });

for (const difficulty of ['简单', '普通', '困难']) {
  const seen = new Set();
  for (let i = 0; i < 1000; i++) {
    const question = logic.makeQuestion(difficulty);
    const expression = question.text.replaceAll('−', '-').replaceAll('×', '*');
    const actual = Function(`return (${expression})`)();
    const withoutBrackets = Function(`return (${expression.replaceAll(/[()]/g, '')})`)();
    assert.equal(actual, question.answer, `${difficulty}: ${question.text}`);
    assert.ok(Number.isInteger(actual) && actual > 0, 'The digit keypad must be able to enter every answer');
    assert.notEqual(actual, withoutBrackets, `${difficulty}: brackets do not affect ${question.text}`);
    assert.equal((question.text.match(/[+−×]/g) || []).length, 3);
    seen.add(question.text);
  }
  assert.ok(seen.size > 100, `${difficulty}: too few distinct questions`);
}
console.log('Question arithmetic and meaningful brackets: passed');
