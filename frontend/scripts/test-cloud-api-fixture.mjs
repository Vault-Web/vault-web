import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const frontendRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const fixturePath = join(
  frontendRoot,
  "openapi/fixtures/cloud-generator-v1.yaml",
);
const generator = join(frontendRoot, "scripts/generate-cloud-api.mjs");

const sandbox = mkdtempSync(join(tmpdir(), "cloud-api-fixture-"));
const changedFixtureDirectory = mkdtempSync(
  join(frontendRoot, ".cloud-openapi-fixture-"),
);
const target = join(changedFixtureDirectory, "generated-client");
const snapshot = join(sandbox, "first-run");
const env = {
  ...process.env,
  CLOUD_OPENAPI_SPEC: fixturePath,
  CLOUD_OPENAPI_OUTPUT: relative(frontendRoot, target),
};

const run = (args, expectedStatus = 0, expectedOutput, overrides = {}) => {
  const result = spawnSync(process.execPath, [generator, ...args], {
    cwd: frontendRoot,
    env: { ...env, ...overrides },
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.status === 0 || result.status !== expectedStatus) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
  if (result.status !== expectedStatus) {
    throw new Error(
      `Expected exit code ${expectedStatus}, got ${result.status}`,
    );
  }
  if (expectedOutput && !output.includes(expectedOutput)) {
    throw new Error(
      `Expected output to include ${expectedOutput}, got ${output}`,
    );
  }
};

const files = (directory) => {
  const found = [];
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) found.push(path.slice(directory.length + 1));
    }
  };
  visit(directory);
  return found.sort();
};

const combinedText = (directory) =>
  files(directory)
    .map((file) => readFileSync(join(directory, file), "utf8"))
    .join("\n");

const sameTree = (left, right) => {
  const leftFiles = files(left);
  const rightFiles = files(right);
  return (
    JSON.stringify(leftFiles) === JSON.stringify(rightFiles) &&
    leftFiles.every((file) =>
      readFileSync(join(left, file)).equals(readFileSync(join(right, file))),
    )
  );
};

try {
  // Invalid paths must fail before reading a contract or starting Docker.
  // Even if validation regresses, these checks cannot replace any files.
  const missingSpec = join(changedFixtureDirectory, "missing.yaml");
  const linked = join(changedFixtureDirectory, "linked");
  const directoryLink = process.platform === "win32" ? "junction" : "dir";
  symlinkSync(sandbox, linked, directoryLink);
  for (const output of [
    "",
    ".",
    "generated/..",
    frontendRoot,
    "..",
    "../other-frontend",
    changedFixtureDirectory,
    join(linked, "client"),
    "openapi",
    "scripts",
    "package.json",
  ]) {
    run(["--check"], 1, "CLOUD_OPENAPI_OUTPUT", {
      CLOUD_OPENAPI_SPEC: missingSpec,
      CLOUD_OPENAPI_OUTPUT: output,
    });
  }
  for (const spec of [".", "openapi"]) {
    run(["--check"], 1, "CLOUD_OPENAPI_SPEC", { CLOUD_OPENAPI_SPEC: spec });
  }

  // A normal run must preserve unrelated contents. Use a disposable target
  // and a missing contract so a regression cannot start generation here.
  const occupied = join(changedFixtureDirectory, "unrelated");
  mkdirSync(occupied);
  const unrelated = join(occupied, "keep.txt");
  writeFileSync(unrelated, "keep");
  const expectOccupiedRejected = () =>
    run([], 1, "CLOUD_OPENAPI_OUTPUT", {
      CLOUD_OPENAPI_SPEC: missingSpec,
      CLOUD_OPENAPI_OUTPUT: occupied,
    });
  expectOccupiedRejected();
  writeFileSync(join(sandbox, "FILES"), "keep.txt\n");
  symlinkSync(sandbox, join(occupied, ".openapi-generator"), directoryLink);
  expectOccupiedRejected();
  if (readFileSync(unrelated, "utf8") !== "keep") {
    throw new Error("Generator changed an unrelated directory.");
  }

  try {
    run([]);
    if (
      !combinedText(target).includes("listWidgets") ||
      !combinedText(target).includes("getWidget")
    ) {
      throw new Error(
        "Initial fixture generation must contain both listWidgets and getWidget.",
      );
    }
    cpSync(target, snapshot, { recursive: true });

    run([]);
    if (!sameTree(snapshot, target)) {
      throw new Error("Repeated fixture generation produced different output.");
    }

    const staleFile = files(target)[0];
    if (!staleFile) {
      throw new Error("Fixture generation produced no files.");
    }
    writeFileSync(join(target, staleFile), "\n// intentionally stale\n", {
      flag: "a",
    });
    run(["--check"], 1, "Generated Cloud client is stale. Changed files:");

    const changedFixture = readFileSync(fixturePath, "utf8").replace(
      /  \/widgets\/\{id\}:\n[\s\S]*?(?=components:)/,
      "",
    );
    const changedPath = join(
      changedFixtureDirectory,
      "cloud-generator-v2.yaml",
    );
    writeFileSync(changedPath, changedFixture);
    env.CLOUD_OPENAPI_SPEC = changedPath;

    mkdirSync(join(target, "api"), { recursive: true });
    writeFileSync(join(target, "obsolete-sentinel.ts"), "// obsolete\n");
    writeFileSync(join(target, "api", "obsolete-nested.ts"), "// obsolete\n");

    run([]);
    if (
      existsSync(join(target, "obsolete-sentinel.ts")) ||
      existsSync(join(target, "api", "obsolete-nested.ts"))
    ) {
      throw new Error("Regeneration retained obsolete sentinel files.");
    }
    const regeneratedText = combinedText(target);
    if (regeneratedText.includes("getWidget")) {
      throw new Error("Regeneration retained the removed getWidget operation.");
    }
    if (!regeneratedText.includes("listWidgets")) {
      throw new Error(
        "Regeneration removed the retained listWidgets operation.",
      );
    }
    run(["--check"]);
  } finally {
    rmSync(target, { recursive: true, force: true });
  }

  console.log("Cloud OpenAPI fixture generation regression test passed.");
} finally {
  rmSync(sandbox, { recursive: true, force: true });
  rmSync(changedFixtureDirectory, { recursive: true, force: true });
}
