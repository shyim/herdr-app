import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";
import { phpLines } from "../defaults/mods/changes/php.js";

const source = await readFile(new URL("../defaults/mods/changes/main.js", import.meta.url), "utf8");
const Changes = new Function("View", "phpLines", `${source.replace(/^import .*;\n/gm, "").replace("export default class", "class")}; return Changes;`)(class {}, phpLines);
const kind = (row: { text: string; kind: string }[], text: string) => row.find(token => token.text.includes(text))?.kind;

test("PHP changes highlight keywords, variables, functions and literals without changing text", () => {
  const text = '<?php\nreadonly class Example {\n  public function value(int $n): string { return sprintf("héllo %d", 42); }\n}\n';
  const lines = phpLines(text);
  expect(lines.map(row => row.map(token => token.text).join("")).join("\n")).toBe(text);
  expect(kind(lines[1], "readonly")).toBe("keyword");
  expect(kind(lines[2], "$n")).toBe("variable");
  expect(kind(lines[2], "sprintf")).toBe("function");
  expect(kind(lines[2], "héllo")).toBe("string");
  expect(kind(lines[2], "42")).toBe("number");
});

test("PHP embedded HTML, attributes and multiline strings keep their state", () => {
  const lines = phpLines('<p>class return 42</p>\n<?php\n#[Example]\n/* comment\nstill comment */ echo "hello\nworld"; // done ?>HTML\n<?= true ?>');
  expect(lines[0]).toEqual([{ text: "<p>class return 42</p>", kind: null }]);
  expect(kind(lines[2], "Example")).not.toBe("comment");
  expect(kind(lines[4], "still comment")).toBe("comment");
  expect(kind(lines[4], "echo")).toBe("keyword");
  expect(kind(lines[5], "world")).toBe("string");
  expect(kind(lines[5], "HTML")).toBeNull();
  expect(kind(lines[6], "true")).toBe("constant");
});

test("PHP heredoc and nowdoc end at indented closing identifiers", () => {
  const text = "<?php\n$x = <<<'END'\nreturn $raw;\n  END; echo 1;\n$y = <<<TEXT\nmore text\nTEXT, 2;";
  const lines = phpLines(text);
  expect(lines.map(row => row.map(token => token.text).join("")).join("\n")).toBe(text);
  expect(kind(lines[2], "return")).toBe("string");
  expect(kind(lines[3], "echo")).toBe("keyword");
  expect(kind(lines[5], "more text")).toBe("string");
  expect(kind(lines[6], "2")).toBe("number");
});

test("Changes uses original line numbers and separate versions across omitted context", () => {
  const view = new Changes();
  const before = phpLines('<?php\n/*\nold\n*/\nreturn 1;');
  const after = phpLines('<?php\n\necho "new";\n\nreturn 2;');
  view.setLines(['@@ -3 +3 @@', '-old', '+echo "new";', '@@ -5 +5 @@', '-return 1;', '+return 2;'], { before, after });
  expect(kind(view.rows[1].tokens, "old")).toBe("comment");
  expect(kind(view.rows[2].tokens, "echo")).toBe("keyword");
  expect(kind(view.rows[4].tokens, "return")).toBe("keyword");
  expect(kind(view.rows[5].tokens, "2")).toBe("number");
  view.setLines(['@@ -3 +3 @@', '+different contents'], { before, after });
  expect(view.rows[1].tokens).toBeUndefined();
  view.setLines(['@@ -1 +1 @@', '+plain text']);
  expect(view.rows[1].tokens).toBeUndefined();
});

test("Changes loads PHP source versions for tracked, deleted and untracked files", async () => {
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = await mkdtemp(join(tmpdir(), "herdr-changes-"));
  const exec = async (command: string, args: string[]) => {
    const p = Bun.spawn([command, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", windowsHide: true });
    const [code, stdout, stderr] = await Promise.all([p.exited, new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { code, stdout, stderr };
  };
  try {
    for (const args of [["init", "--quiet"], ["config", "user.name", "Test"], ["config", "user.email", "test@example.invalid"], ["config", "commit.gpgsign", "false"]]) {
      expect((await exec("git", args)).code).toBe(0);
    }
    await writeFile(join(root, "example.php"), "<?php\n/*\nold\n*/\n");
    expect((await exec("git", ["add", "."])).code).toBe(0);
    expect((await exec("git", ["commit", "--quiet", "-m", "fixture"])).code).toBe(0);
    await writeFile(join(root, "example.php"), '<?php\n\necho "new";\n\n');
    const LiveChanges = new Function("View", "phpLines", "exec", "readTextFile", "spaces", "panes", "focused",
      `${source.replace(/^import .*;\n/gm, "").replace("export default class", "class")}; return Changes;`)(
      class {}, phpLines, exec, (path: string) => readFile(path, "utf8"),
      () => [{ active: true, folder: root }], () => [], () => ({}));
    const view = new LiveChanges();
    view.root = root; view.on = null; view.hasHead = true; view.open = "example.php";
    view.files = [{ path: view.open }];
    const context = JSON.stringify({ cwd: root, on: null });
    await view.load(view.open, context);
    expect(kind(view.rows.find((row: any) => row.text === "old").tokens, "old")).toBe("comment");
    expect(kind(view.rows.find((row: any) => row.text === 'echo "new";').tokens, "echo")).toBe("keyword");
    await rm(join(root, "example.php"));
    await view.load(view.open, context);
    expect(kind(view.rows.find((row: any) => row.text === "old").tokens, "old")).toBe("comment");
    view.open = "new.PHP"; view.files = [{ path: view.open, fresh: true }];
    await writeFile(join(root, view.open), "<?php\nreturn 42;\n");
    await view.load(view.open, context);
    expect(kind(view.rows[2].tokens, "return")).toBe("keyword");
  } finally { await rm(root, { recursive: true, force: true }); }
});
