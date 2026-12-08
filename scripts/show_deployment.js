const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const deployment = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "deployments", "sepolia.json"), "utf8")
  );
  const dao = await hre.ethers.getContractAt("DAO", deployment.contract);
  const code = await hre.ethers.provider.getCode(deployment.contract);

  console.log("=== Сведения о развёрнутом DAO в Sepolia ===");
  console.log("Сеть: Sepolia, chainId:", deployment.chainId);
  console.log("Адрес контракта:", deployment.contract);
  console.log("Транзакция деплоя:", deployment.deployTx);
  console.log("Блок деплоя:", deployment.deployBlock);
  console.log("Код контракта в сети:", code.length > 2 ? "присутствует" : "отсутствует");
  console.log("Размер байткода:", (code.length - 2) / 2, "байт");
  console.log("Ссылка:", `https://sepolia.etherscan.io/address/${deployment.contract}`);

  console.log("\nГолоса, розданные при деплое:");
  deployment.founders.forEach((founder, index) => {
    console.log(`  ${index + 1}. ${founder} — ${deployment.votes[index]} голосов`);
  });

  console.log("\nТекущее состояние (чтение из блокчейна):");
  const count = Number(await dao.foundersCount());
  for (let i = 0; i < count; i++) {
    const founder = await dao.founders(i);
    const votes = await dao.votesOf(founder);
    const active = await dao.isFounder(founder);
    console.log(`  ${i + 1}. ${founder} — ${votes} голосов, учредитель: ${active}`);
  }

  console.log("\nВсего голосов:", (await dao.totalVotes()).toString());
  console.log("Создано голосований:", (await dao.proposalCount()).toString());
  console.log("Создано заявок на передачу голосов:", (await dao.transferCount()).toString());
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
