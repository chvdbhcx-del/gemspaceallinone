// «По номерам» of «Рассылка» (desktop/ui/numbers.js, also on the iPhone site): how a list is read, the check, who
// gets the message. NumbersTest.kt has the same cases for Android.
//   node tests/ui/numbers.spec.js
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const window = {};
new Function('window', fs.readFileSync(path.join(__dirname, '../../desktop/ui/numbers.js'), 'utf8'))(window);
const N = window.hvNumbers;

async function main() {
  const r = N.parse('телефон;имя\r\n+7 999 000-10-01; Анна\n89990001002, Пётр\n9990001003 Ольга К.\n"Иван";"8 (999) 000-10-04"\n+380 50 000 10 05\n12345\n');
  assert.deepStrictEqual(r.people.map((x) => x.p + '|' + x.n), ['79990001001|Анна', '79990001002|Пётр', '79990001003|Ольга К.', '79990001004|Иван', '380500001005|']);
  assert.deepStrictEqual(r.bad, ['12345']);
  console.log('ok  a list is read: Russian numbers any way, others with +, names, a table from Excel');

  assert.strictEqual(N.personal('Здравствуйте, {имя}! Как дела?', 'tel:79990001001#1#Анна Петрова'), 'Здравствуйте, Анна! Как дела?');
  assert.strictEqual(N.personal('Привет {имя}! Как дела?', 'tel:79990001001#1#'), 'Привет! Как дела?');
  assert.strictEqual(N.personal('{имя}, добрый день', 'tel:79990001001#1#@anna'), 'добрый день');
  assert.strictEqual(N.personal('Привет, {имя}', 'Ирина Морозова'), 'Привет, Ирина');
  console.log('ok  {имя} leaves no hole when the name is not known');

  let kept = null, naps = 0;
  const make = (ask, more) => N.create({ load: () => kept, save: (d) => { kept = JSON.parse(JSON.stringify(d)); }, ask, changed() {}, nap: async () => { naps++; }, ...more });
  const answers = { 79990001001: '{"id":"501","name":"anna"}', 79990001002: '{"id":"502","name":"Пётр | К#","kept":true}', 79990001003: '', 79990001004: 'me' };
  let my = make(async (a, p) => { assert.strictEqual(a, 'a'); return answers[p]; });
  assert.deepStrictEqual([my.add('+79990001001 Анна\n+79990001002\n+79990001003\n+79990001004\n+79990001001').added, my.add('+79990001002').dup], [4, 1]);
  await my.check('a');
  assert.deepStrictEqual(my.list.map(my.say), ['есть аккаунт', 'есть аккаунт, остался в контактах', 'не найден', 'ваш номер']);
  assert.strictEqual(naps, 3, 'a pause between two numbers');
  const items = my.items(['a', 'b']);
  assert.deepStrictEqual(items, [{ account: 'a', name: 'tel:79990001001#501#Анна' }, { account: 'b', name: 'tel:79990001002#502#Пётр К' }]);
  assert.strictEqual(N.title(items[0].name), 'Анна, +7 999 000-10-01');
  my.wrote(items[0].name); my.wrote('Кафе');
  my = make(async () => { throw new Error('not asked'); });
  assert.deepStrictEqual(my.picked().map((x) => x.p), ['79990001002'], 'after a restart nobody gets it twice');
  my.clear(); my.add('+79990001001');
  assert.strictEqual(my.say(my.list[0]), 'уже писали', 'known also when the number is added again');
  console.log('ok  found numbers go to the accounts in turn, and only once');

  kept = null;
  my = make(async () => { throw new Error('E_STOP: Слишком часто'); });
  my.add('+79990001001\n+79990001002');
  await my.check('a');
  assert.deepStrictEqual([my.list.map((x) => x.st), my.reason, my.running], [['err', undefined], 'Слишком часто. Проверка остановлена.', false]);
  let n = 0;
  my = make(async () => { n++; throw 'Страница не ответила'; });
  my.add([1, 2, 3, 4, 5].map((i) => '+7999000100' + i).join('\n'));
  await my.check('a');
  assert.deepStrictEqual([n, my.list.filter((x) => x.st === 'err').length], [3, 3], 'three errors in a row stop it');
  n = 0;
  my = make(async () => { n++; my.halt(); return ''; });
  await my.check('a');
  assert.strictEqual(n, 1, 'stopped by the user after the number on its way');
  my = make(async () => assert.fail('asked'), { may: () => 'Идёт рассылка' });
  await my.check('a');
  assert.strictEqual(my.reason, 'Идёт рассылка');
  console.log('ok  the check stops on a limit, on three errors and by hand');
}
main().catch((e) => { console.error('FAIL numbers.spec: ' + (e && e.stack || e)); process.exit(1); });
