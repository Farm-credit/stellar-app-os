import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contractRoot = resolve(root, "contracts/solidity");
const artifactPath = resolve(
  contractRoot,
  "out/CarbonCreditNFT.sol/CarbonCreditNFT.json",
);
const outputPath = resolve(
  contractRoot,
  "abi/CarbonCreditNFT.json",
);

execFileSync(
  "forge",
  ["build", "--root", contractRoot, "--extra-output-files", "abi"],
  { cwd: root, stdio: "inherit" },
);

const artifact = JSON.parse(readFileSync(artifactPath, "utf8"));
const metadata =
  typeof artifact.metadata === "string"
    ? JSON.parse(artifact.metadata)
    : artifact.metadata;
if (!Array.isArray(artifact.abi) || artifact.abi.length === 0) {
  throw new Error("Foundry artifact did not contain a compiled CarbonCreditNFT ABI");
}

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(
  outputPath,
  `${JSON.stringify(
    {
      contractName: "CarbonCreditNFT",
      sourceName: "CarbonCreditNFT.sol",
      compilerVersion: metadata?.compiler?.version ?? "0.8.20",
      abi: artifact.abi,
    },
    null,
    2,
  )}\n`,
);
process.stdout.write(`Exported CarbonCreditNFT ABI to ${outputPath}\n`);
