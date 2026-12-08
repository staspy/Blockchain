const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const [deployer] = await hre.ethers.getSigners();

  if (!deployer) {
    throw new Error("Нет подписчика. Проверьте PRIVATE_KEY в файле .env");
  }

  const founder2 = process.env.FOUNDER2_ADDRESS;
  const founder3 = process.env.FOUNDER3_ADDRESS;

  if (!founder2 || !founder3) {
    throw new Error("В .env должны быть FOUNDER2_ADDRESS и FOUNDER3_ADDRESS");
  }

  const founders = [deployer.address, founder2, founder3];
  const votes = [400n, 350n, 250n];

  console.log("=== Деплой DAO в тестовую сеть Sepolia ===");
  console.log("Сеть: Sepolia (chainId 11155111)");
  console.log("Аккаунт деплоя:", deployer.address);
  console.log(
    "Баланс деплоя:",
    hre.ethers.formatEther(await hre.ethers.provider.getBalance(deployer.address)),
    "ETH"
  );
  console.log("Учредители и голоса:");
  founders.forEach((address, index) => {
    console.log(`  ${index + 1}. ${address} — ${votes[index]} голосов`);
  });
  console.log("Всего голосов:", votes.reduce((sum, item) => sum + item, 0n).toString());

  const DAO = await hre.ethers.getContractFactory("DAO");
  const dao = await DAO.deploy(founders, votes);
  await dao.waitForDeployment();

  const address = await dao.getAddress();
  const deploymentTx = dao.deploymentTransaction();
  const receipt = await deploymentTx.wait();

  console.log("\nКонтракт DAO задеплоен.");
  console.log("Адрес контракта:", address);
  console.log("Хеш транзакции деплоя:", deploymentTx.hash);
  console.log("Номер блока:", receipt.blockNumber);
  console.log("Газ деплоя:", receipt.gasUsed.toString());
  console.log("Ссылка в Etherscan:", `https://sepolia.etherscan.io/address/${address}`);

  // Пополняем тестовые кошельки учредителей, чтобы они могли голосовать.
  // Это нужно только для демонстрации в тестовой сети.
  console.log("\n=== Пополнение кошельков учредителей ===");
  for (const keyName of ["FOUNDER2_KEY", "FOUNDER3_KEY"]) {
    const wallet = new hre.ethers.Wallet(process.env[keyName], hre.ethers.provider);
    const balance = await hre.ethers.provider.getBalance(wallet.address);
    if (balance < hre.ethers.parseEther("0.001")) {
      const fundTx = await deployer.sendTransaction({
        to: wallet.address,
        value: hre.ethers.parseEther("0.003"),
      });
      await fundTx.wait();
      console.log(`Пополнен ${wallet.address} на 0.003 ETH, tx: ${fundTx.hash}`);
    } else {
      console.log(`Баланс ${wallet.address} уже достаточен: ${hre.ethers.formatEther(balance)} ETH`);
    }
  }

  const deployment = {
    network: hre.network.name,
    chainId: Number((await hre.ethers.provider.getNetwork()).chainId),
    contract: address,
    deployTx: deploymentTx.hash,
    deployBlock: receipt.blockNumber,
    deployer: deployer.address,
    founders,
    votes: votes.map((vote) => vote.toString()),
    deployedAt: new Date().toISOString(),
  };

  const deploymentsDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(deploymentsDir, { recursive: true });
  const deploymentFile = path.join(deploymentsDir, `${hre.network.name}.json`);
  fs.writeFileSync(deploymentFile, JSON.stringify(deployment, null, 2));
  console.log("\nДанные деплоя сохранены в", deploymentFile);

  const envFile = path.join(__dirname, "..", ".env");
  let envText = fs.readFileSync(envFile, "utf8");
  envText = envText
    .replace(/^CONTRACT_ADDRESS=.*$/m, `CONTRACT_ADDRESS=${address}`)
    .replace(/^EXPLORER_URL=.*$/m, "EXPLORER_URL=https://sepolia.etherscan.io");
  fs.writeFileSync(envFile, envText);
  console.log("Адрес контракта записан в .env");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
