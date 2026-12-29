import ts from "typescript";
import { resolve, relative } from "node:path";
import { expect, it } from "vitest";

const root = resolve("src");
const records = "repos/assignment-review.ts";
const domain = "services/assignment-lifecycle.ts";
const owner = "services/assignment-delivery.ts";

// Compile the actual tree plus deliberately invalid adapters. Resolve imports
// through the checker so renaming a reader or adding a barrel buys no exception.
it("keeps assignment decisions behind the transaction and policy boundaries", () => {
  const bad = new Map([
    ["routes/unsafe-receipt.ts", 'import {updateWorkProduct as write} from "../repos/work-products"; write()'],
    ["services/unsafe-check.ts", 'import {putResultCheckWithin as schedule} from "./schedule"; schedule()'],
    ["services/barrel.ts", 'export {readReview as load} from "../repos/assignment-review"'],
    ["services/alias.ts", 'import {load as read} from "./barrel"; read(null,null)'],
    ["services/copied.ts", "const sql = `select body from documents where key='assignment-review-v1'`"],
    ["services/leak.ts", 'import {reviewAtRelease as get} from "../repos/assignment-review"; async function load(){ const {status: verdict} = (await get(null,"","","",new Date()))!; return verdict }'],
    ["services/write.ts", 'const options = {deliveryRecord:true}'],
    ["services/bypass.ts", 'import {tasks as jobs} from "@hindsightai/db"; const patch = {assigneeId:null}; tx.update(jobs).set(patch)'],
    ["services/raw.ts", 'const update = `update "flywheel"."tasks" as t set business_function_id = null`'],
    ["services/interpolated.ts", 'import {tasks as board} from "@hindsightai/db"; sql`update ${board} set assignee_kind = null`'],
    ["services/side.ts", 'import type {ReviewRecord as Row} from "../repos/assignment-review"; function ok(x:Row){return x.status === "accepted"}'],
  ]);
  const options: ts.CompilerOptions = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict:true, types:[], skipLibCheck:true };
  const host = ts.createCompilerHost(options);
  const read = host.readFile, exists = host.fileExists;
  host.readFile = file => bad.get(relative(root,file)) ?? read(file);
  host.fileExists = file => bad.has(relative(root,file)) || exists(file);
  const files = [...ts.sys.readDirectory(root,[".ts"]), ...Array.from(bad.keys(),f=>resolve(root,f))];
  const program = ts.createProgram(files, options, host);
  const checker = program.getTypeChecker();
  const errors = new Set<string>();
  for (const path of files) {
    const file = relative(root,path);
    if (file === records) continue;
    const source = program.getSourceFile(path)!;
    const flag = (rule:string) => errors.add(file+" "+rule);
    const isTaskTable = (expression: ts.Expression) => {
      const type = checker.getTypeAtLocation(expression);
      return ["assigneeId", "assigneeKind", "businessFunctionId", "identifier", "$inferSelect"].every(key => type.getProperty(key));
    };
    function visit(n: ts.Node) {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "set") {
        const update = n.expression.expression;
        if (ts.isCallExpression(update) && ts.isPropertyAccessExpression(update.expression) &&
          update.expression.name.text === "update" && update.arguments[0] && isTaskTable(update.arguments[0]) && n.arguments[0]) {
          const patch = checker.getTypeAtLocation(n.arguments[0]);
          const changesWorker = ["assigneeKind", "assigneeId", "businessFunctionId"].some(key => patch.getProperty(key));
          const writer = ts.findAncestor(n, ts.isFunctionDeclaration);
          if (changesWorker && !(file === "repos/tasks.ts" && writer?.name?.text === "updateTask")) flag("worker write");
        }
      }
      if (ts.isStringLiteralLike(n) || (ts.isTemplateExpression(n) && /\bupdate\b/i.test(n.getText(source)))) {
        const query = ts.isTemplateExpression(n)
          ? n.head.text + n.templateSpans.map(s => (isTaskTable(s.expression) ? "tasks" : "?") + s.literal.text).join("")
          : n.text;
        if (/\bupdate\s+(?:flywheel\.)?tasks\b[^;]*\bset\b[^;]*\b(?:assignee_id|assignee_kind|business_function_id)\s*=/i.test(query.replaceAll('"', "")))
          flag("worker write");
      }
      if (file === domain) {
        if (impure(n)) flag("impure");
      }
      if ((ts.isStringLiteralLike(n) || ts.isTemplateLiteralToken(n)) && n.text.includes("assignment-review-v1")) flag("raw key");
      if (file !== owner && file !== "services/documents.ts" && (ts.isIdentifier(n) || ts.isStringLiteral(n)) &&
          n.text === "deliveryRecord") flag("write bypass");
      if (ts.isIdentifier(n) && !ts.isImportSpecifier(n.parent) && !ts.isExportSpecifier(n.parent)) {
        const ref = checker.getSymbolAtLocation(n);
        if (ref) {
          const symbol = ref.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(ref) : ref;
          if (symbol.name === "putResultCheckWithin" && !["services/schedule.ts", "services/stage-moves.ts"].includes(file))
            flag("result scheduling");
          if (file.startsWith("routes/") && symbol.declarations?.some(d =>
            (symbol.name === "updateWorkProduct" && relative(root, d.getSourceFile().fileName) === "repos/work-products.ts") ||
            ["captureLookbackWithin", "recordPersonEvidenceWithin", "applyOutcomeWithin"].includes(symbol.name)))
            flag("outcome write");
          if (symbol.declarations?.some(d => relative(root,d.getSourceFile().fileName) === records)) {
            const name = symbol.name;
            if (["readReview","parseReview","REVIEW","SPEC","readSpec","readHandoffSpec","decisionRecordsAtClose"].includes(name) && file !== owner) flag("raw record");
            if (name === "reviewAtRelease" && file !== "services/lookback-evidence.ts") flag("historical reader");
            if (name === "ReviewRecord" && (file !== owner && file !== domain || ts.isExpression(n) && !ts.isTypeReferenceNode(n.parent))) flag("raw type");
          }
        }
      }
      if (file !== domain && ts.isVariableDeclaration(n) && n.initializer && ts.isObjectBindingPattern(n.name) &&
          n.name.elements.some(e=>(e.propertyName ?? e.name).getText(source)==="status")) {
        const t = checker.getNonNullableType(checker.getTypeAtLocation(n.initializer));
        if (["ownerRun","corrections","inventory","snapshot"].every(k => t.getProperty(k))) flag("raw status");
      }
      if (file !== domain && ((ts.isPropertyAccessExpression(n) && n.name.text === "status") ||
          (ts.isElementAccessExpression(n) && n.argumentExpression.getText(source).match(/^["']status["']$/)))) {
        const t = checker.getNonNullableType(checker.getTypeAtLocation(n.expression));
        if (["ownerRun","corrections","inventory","snapshot"].every(k => t.getProperty(k))) flag("raw status");
      }
      if (ts.isCallExpression(n) && ["directionHash","assignmentPhase"].includes(n.expression.getText(source))) flag("retired");
      ts.forEachChild(n,visit);
    }
    visit(source);
  }
  expect([...errors].sort()).toEqual(["routes/unsafe-receipt.ts outcome write","services/alias.ts raw record","services/bypass.ts worker write","services/copied.ts raw key",
    "services/interpolated.ts worker write",
    "services/leak.ts historical reader","services/leak.ts raw status","services/raw.ts worker write",
    "services/side.ts raw status","services/side.ts raw type","services/unsafe-check.ts result scheduling","services/write.ts write bypass"]);
}, 90000);


function impure(n: ts.Node) {
  return (ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly) ||
    (ts.isExportDeclaration(n) && !!n.moduleSpecifier && !n.isTypeOnly) ||
    (ts.isImportEqualsDeclaration(n) && !n.isTypeOnly) ||
    (ts.isIdentifier(n) && ["Date","fetch","require","process","setTimeout","performance","random","crypto"].includes(n.text)) ||
    n.kind === ts.SyntaxKind.ImportKeyword;
}

it.each([
  'import { sql as query } from "drizzle-orm"',
  'export { readSpec as current } from "../repos/assignment-review"',
  'import db = require("@hindsightai/db")',
  'const load = () => import("./wakes")',
])("rejects runtime policy dependencies through %s", text => {
  const source = ts.createSourceFile(domain, text, ts.ScriptTarget.Latest, true);
  function violates(n: ts.Node): true | undefined {
    return impure(n) || ts.forEachChild(n, violates);
  }
  expect(violates(source)).toBe(true);
});

it("a new delivery outcome fails typechecking in the real transaction adapter", () => {
  const options: ts.CompilerOptions = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, types: [], skipLibCheck: true };
  const host = ts.createCompilerHost(options);
  const read = host.readFile;
  host.readFile = path => {
    const source = read(path);
    if (relative(root, path) !== domain || !source) return source;
    const file = ts.createSourceFile(path, source, options.target!, true);
    const policy = file.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "deliveryTransition");
    if (!policy || !ts.isFunctionDeclaration(policy)) throw new Error("Missing delivery policy");
    const at = policy.body!.statements.pos;
    return source.slice(0, at) + 'if (actor) return { kind: "futureOutcome" } as const;' + source.slice(at);
  };
  const path = resolve(root, owner);
  const program = ts.createProgram([path], options, host);
  const errors = program.getSemanticDiagnostics(program.getSourceFile(path)!);
  expect(errors.some(e => /futureOutcome.*never/s.test(ts.flattenDiagnosticMessageText(e.messageText, " ")))).toBe(true);
}, 90000);
