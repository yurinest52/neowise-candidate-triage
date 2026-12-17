import assert from "node:assert/strict";
import { once } from "node:events";
import { after, test } from "node:test";
import { server } from "../server.mjs";

server.listen(0, "127.0.0.1");
await once(server, "listening");
after((_, done) => server.close(done));
const url = `http://127.0.0.1:${server.address().port}/api/triage`;

async function post(body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  return { status: response.status, body: await response.json() };
}

for (const [text, topic] of [
  ["Когда будет доставка?", "delivery"],
  ["Какая цена?", "pricing"],
  ["Как с вами связаться?", "other"],
]) {
  test(`Возвращает тему ${topic} и черновик`, async () => {
    const response = await post(JSON.stringify({ text }));
    assert.deepEqual(response, {
      status: 200,
      body: { status: "ready", topic, draft: "Спасибо за обращение. Уточним детали заявки." },
    });
  });
}

for (const [name, body] of [
  ["пустая строка", JSON.stringify({ text: "" })],
  ["только пробельные символы", JSON.stringify({ text: " \t\n " })],
  ["отсутствует text", "{}"],
  ["text — число", JSON.stringify({ text: 42 })],
  ["text — массив", JSON.stringify({ text: ["доставка"] })],
  ["тело null", "null"],
  ["пустое тело", ""],
  ["битый JSON", '{"text":'],
  ["неверная кодировка UTF-8", Buffer.from('{"text":"\xff"}', "latin1")],
]) {
  test(`Отклоняет ввод, если ${name}`, async () => {
    assert.deepEqual(await post(body), { status: 400, body: { status: "invalid_input" } });
  });
}

test("Сбой одной заявки не влияет на параллельный разбор другой", async () => {
  const [slow, normal] = await Promise.all([
    post(JSON.stringify({ text: "Доставка [timeout]" })),
    post(JSON.stringify({ text: "Какая цена?" })),
  ]);
  assert.deepEqual(slow, {
    status: 200,
    body: { status: "manual_review", topic: null, draft: null },
  });
  assert.equal(normal.status, 200);
  assert.equal(normal.body.status, "ready");
  assert.equal(normal.body.topic, "pricing");
});

for (const text of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]", "[timeout]"]) {
  test(`Отправляет на ручной разбор при ${text}`, async () => {
    const start = performance.now();
    const response = await post(JSON.stringify({ text }));
    const elapsed = performance.now() - start;
    assert.deepEqual(response, {
      status: 200,
      body: { status: "manual_review", topic: null, draft: null },
    });
    if (text === "[timeout]") {
      // Запас на планировщик и HTTP при лимите 300 мс и задержке имитатора 1200 мс.
      assert.ok(elapsed < 900, `Ожидание заняло ${elapsed.toFixed(0)} мс`);
    }
  });
}
