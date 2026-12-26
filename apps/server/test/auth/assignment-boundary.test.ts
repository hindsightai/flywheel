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
    ["services/barrel.ts", 'export {readReview as load} from "../repos/assignment-review"'],
    ["services/alias.ts", 'import {load as read} from "./barrel"; read(null,null)'],
    ["services/copied.ts", "const sql = `select body from documents where key='assignment-review-v1'`"],
    ["services/leak.ts", 'import {reviewAtRelease as get} from "../repos/assignment-review"; async function load(){ const {status: verdict} = (await get(null,"","","",new Date()))!; return verdict }'],
    ["services/write.ts", 'const options = {deliveryRecord:true}'],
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
    function visit(n: ts.Node) {
      if (file === domain) {
        if ((ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly) ||
          (ts.isIdentifier(n) && ["Date","fetch","require","process","setTimeout","performance","random","crypto"].includes(n.text)) ||
          n.kind === ts.SyntaxKind.ImportKeyword) flag("impure");
      }
      if ((ts.isStringLiteralLike(n) || ts.isTemplateLiteralToken(n)) && n.text.includes("assignment-review-v1")) flag("raw key");
      if (file !== owner && file !== "services/documents.ts" && (ts.isIdentifier(n) || ts.isStringLiteral(n)) &&
          n.text === "deliveryRecord") flag("write bypass");
      if (ts.isIdentifier(n) && !ts.isImportSpecifier(n.parent) && !ts.isExportSpecifier(n.parent)) {
        const ref = checker.getSymbolAtLocation(n);
        if (ref) {
          const symbol = ref.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(ref) : ref;
          if (symbol.declarations?.some(d => relative(root,d.getSourceFile().fileName) === records)) {
            const name = symbol.name;
            if (["readReview","parseReview","REVIEW","SPEC","readSpec","readHandoffSpec"].includes(name) && file !== owner) flag("raw record");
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
  expect([...errors].sort()).toEqual(["services/alias.ts raw record","services/copied.ts raw key",
    "services/leak.ts historical reader","services/leak.ts raw status",
    "services/side.ts raw status","services/side.ts raw type","services/write.ts write bypass"]);
}, 90000);
