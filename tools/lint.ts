import { resolve } from "node:path";
import ts from "typescript";

const configuration = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
if (configuration.error) throw new Error(ts.flattenDiagnosticMessageText(configuration.error.messageText, "\n"));
const config = ts.parseJsonConfigFileContent(configuration.config as unknown, ts.sys, ".");
if (config.errors.length > 0) {
  throw new Error(config.errors.map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, "\n")).join("\n"));
}
if (config.options.strict !== true || config.options.noImplicitAny === false ||
  config.options.useUnknownInCatchVariables === false) {
  throw new Error("Strict TypeScript and unknown catch variables are required");
}

const projectFiles = new Set(config.fileNames.map((file) => resolve(file)));
const program = ts.createProgram(config.fileNames, config.options);
const checker = program.getTypeChecker();
let failures = 0;

for (const file of program.getSourceFiles()) {
  if (!projectFiles.has(resolve(file.fileName))) continue;
  function report(node: ts.Node): void {
    const position = file.getLineAndCharacterOfPosition(node.getStart(file));
    console.error(`${file.fileName}:${position.line + 1}:${position.character + 1} Avoid the unsafe top type`);
    failures++;
  }
  function visit(node: ts.Node): void {
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      report(node);
    } else if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) &&
      !("type" in node && node.type) && (checker.getTypeAtLocation(node.name).flags & ts.TypeFlags.Any) !== 0) {
      report(node);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
}

if (failures > 0) process.exitCode = 1;
else console.log(`Checked strict typing in ${projectFiles.size} TypeScript files`);
