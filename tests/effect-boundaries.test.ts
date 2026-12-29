import { TypeId } from "effect/Effect";
import { relative } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

// TypeScript allows dropping an Effect or returning one inside an unknown
// tool result. Inspect executable code, ignoring the sandbox source string.
it("keeps backend work lazy and starts the runtime only at Worker boundaries", () => {
  const config = ts.readConfigFile("tsconfig.json", path => ts.sys.readFile(path));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd());
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const checker = program.getTypeChecker();
  const problems: string[] = [];
  const boundaries = ["index.ts", "agent-oauth.ts", "sandbox.ts"];
  const files = program.getSourceFiles().filter(f => !f.isDeclarationFile && !f.fileName.endsWith(".gen.ts")
    && !relative("src", f.fileName).startsWith(".."));

  function isEffect(expression: ts.Expression) {
    const t = checker.getTypeAtLocation(expression);
    return (t.isUnion() ? t.types : [t]).some(type => type.getProperty(TypeId));
  }

  for (const source of files) {
    const file = relative("src", source.fileName).replaceAll("\\", "/");
    function visit(node: ts.Node, generator = false, inDatabase = false, caught = false) {
      function problem(message: string) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        problems.push(file + ":" + (line + 1) + " " + message);
      }
      if (ts.isFunctionLike(node)) {
        // Runs exclusively in the browser and offline log CLI.
        if (file === "logs/aggregate.ts" && node.name?.getText() === "summarize") return;
        generator = "asteriskToken" in node && !!node.asteriskToken;
        caught = false;
        if (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword))
          problem("Use an Effect program for asynchronous work");
      }
      if (ts.isBlock(node) && ts.isTryStatement(node.parent) && node.parent.catchClause) caught = true;
      if (ts.isYieldExpression(node) && caught) problem("Use an Effect failure handler around yield*");
      if (ts.isAwaitExpression(node) || (ts.isYieldExpression(node) && !node.asteriskToken)) problem("Compose with yield*");
      if (ts.isNewExpression(node) && node.expression.getText() === "Promise") problem("Use a binding adapter");
      if (ts.isCallExpression(node)) {
        const name = node.expression.getText();
        if (name === "database") inDatabase = true;
        if (name === "runRequest" && !boundaries.includes(file)) problem("Unexpected runtime entry point");
        if ((name.startsWith("Effect.run") || name.endsWith(".waitUntil")) && file !== "effects/worker.ts")
          problem("Start work through the Worker adapter");
        if (/^Effect\.(tryPromise|promise)$|^Promise\.|^(?:globalThis\.)?fetch$|^AbortSignal\.timeout$/.test(name)
          && !file.startsWith("effects/")) problem("Use an I/O adapter");
        if (!inDatabase && /\.(first|all|raw|run|batch|exec)$/.test(name) && name !== "Effect.all") {
          const parent = checker.getResolvedSignature(node)?.declaration?.parent;
          if (parent && (ts.isInterfaceDeclaration(parent) || ts.isClassDeclaration(parent))
            && parent.name?.text.startsWith("D1")) problem("Run the statement inside database()");
        }
      }
      if (ts.isExpressionStatement(node) || (generator && ts.isReturnStatement(node))) {
        const value = node.expression;
        if (value && !ts.isBinaryExpression(value) && isEffect(value)) problem("An Effect was dropped or returned without yield*");
      }
      ts.forEachChild(node, child => visit(child, generator, inDatabase, caught));
    }
    visit(source);
  }
  expect(files.some(f => f.fileName.endsWith("/src/index.ts"))).toBe(true);
  expect(problems).toEqual([]);
}, 15_000);
