const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

const EXPLORER = "https://sepolia.etherscan.io";

function txLink(hash) {
  return `${EXPLORER}/tx/${hash}`;
}

async function printProposal(dao, proposalId) {
  const proposal = await dao.getProposal(proposalId);
  const results = await dao.getResults(proposalId);

  console.log(`\nГолосование #${proposalId}: ${proposal.title}`);
  console.log("Дедлайн (unix):", proposal.deadline.toString());
  console.log("Проголосовало учредителей:", proposal.votersCount.toString());
  console.log("Суммарный вес голосов:", proposal.totalVotesCast.toString());
  console.log("Статус:", proposal.finalized ? "итоги подведены" : "голосование идёт");

  proposal.options.forEach((option, index) => {
    const percent = results.totalVotesCast === 0n
      ? 0
      : Number(results.percentages[index]) / 100;
    console.log(
      `  [${index}] ${option}: ${proposal.votesPerOption[index]} голосов (${percent.toFixed(2)}%)`
    );
  });

  if (proposal.finalized) {
    console.log(
      `Победил вариант [${proposal.winningOption}]: ${proposal.options[Number(proposal.winningOption)]}`
    );
  }
}

async function main() {
  const deploymentFile = path.join(__dirname, "..", "deployments", "sepolia.json");
  if (!fs.existsSync(deploymentFile)) {
    throw new Error("Сначала выполните: npx hardhat run scripts/deploy.js --network sepolia");
  }

  const deployment = JSON.parse(fs.readFileSync(deploymentFile, "utf8"));
  const [deployer] = await hre.ethers.getSigners();
  const founder2 = new hre.ethers.Wallet(process.env.FOUNDER2_KEY, hre.ethers.provider);
  const founder3 = new hre.ethers.Wallet(process.env.FOUNDER3_KEY, hre.ethers.provider);
  const newFounderAddress = process.env.NEW_FOUNDER_ADDRESS;

  const dao = await hre.ethers.getContractAt("DAO", deployment.contract);

  console.log("=== Демонстрация работы DAO в Sepolia ===");
  console.log("Контракт:", deployment.contract);
  console.log("Etherscan:", `${EXPLORER}/address/${deployment.contract}`);
  console.log("Всего голосов:", (await dao.totalVotes()).toString());
  console.log("Учредителей:", (await dao.foundersCount()).toString());

  console.log("\n=== 1. Создание голосования ===");
  const createTx = await dao.createProposal(
    "Выбор приоритета развития DAO",
    ["Масштабирование", "Аудит безопасности", "Новые партнёрства"],
    3600
  );
  const createReceipt = await createTx.wait();
  console.log("Голосование #1 создано, tx:", createTx.hash);
  console.log("Блок:", createReceipt.blockNumber);
  console.log("Ссылка:", txLink(createTx.hash));

  console.log("\n=== 2. Голосование учредителей ===");
  const vote1Tx = await dao.vote(1, 1);
  await vote1Tx.wait();
  console.log("Основатель 1 (400 голосов) -> вариант 1, tx:", vote1Tx.hash);

  const vote2Tx = await dao.connect(founder2).vote(1, 1);
  await vote2Tx.wait();
  console.log("Основатель 2 (350 голосов) -> вариант 1, tx:", vote2Tx.hash);

  const vote3Tx = await dao.connect(founder3).vote(1, 0);
  await vote3Tx.wait();
  console.log("Основатель 3 (250 голосов) -> вариант 0, tx:", vote3Tx.hash);
  console.log("После голосования всех учредителей итоги подведены автоматически.");

  await printProposal(dao, 1);

  console.log("\n=== 3. Передача 100 голосов новому учредителю ===");
  console.log("Новый учредитель:", newFounderAddress);
  const transferTx = await dao.createTransferRequest(newFounderAddress, 100);
  const transferReceipt = await transferTx.wait();
  console.log("Заявка #1 создана, tx:", transferTx.hash);
  console.log("Блок:", transferReceipt.blockNumber);
  console.log("Ссылка:", txLink(transferTx.hash));

  const approve1Tx = await dao.connect(founder2).voteTransfer(1, true);
  await approve1Tx.wait();
  console.log("Основатель 2 голосует ЗА (350), tx:", approve1Tx.hash);

  const approve2Tx = await dao.connect(founder3).voteTransfer(1, true);
  await approve2Tx.wait();
  console.log("Основатель 3 голосует ЗА (250), tx:", approve2Tx.hash);
  console.log("Сумма ЗА = 600 из 1000 (> 50%). Передача исполнена автоматически.");

  const request = await dao.getTransferRequest(1);
  console.log("Заявка #1: исполнена =", request.executed, ", ЗА =", request.yesVotes.toString());
  console.log("Голоса основателя 1 после передачи:", (await dao.votesOf(deployer.address)).toString());
  console.log("Голоса нового учредителя:", (await dao.votesOf(newFounderAddress)).toString());
  console.log("Всего учредителей:", (await dao.foundersCount()).toString());
  console.log("Всего голосов:", (await dao.totalVotes()).toString());

  console.log("\n=== 4. Голосование с подведением итогов по дедлайну ===");
  const deadlineTx = await dao
    .connect(founder2)
    .createProposal(
      "Бюджет на аудит безопасности",
      ["Увеличить", "Оставить", "Уменьшить"],
      75
    );
  const deadlineReceipt = await deadlineTx.wait();
  console.log("Голосование #2 создано с дедлайном 75 секунд, tx:", deadlineTx.hash);
  console.log("Блок:", deadlineReceipt.blockNumber);

  const dVote1Tx = await dao.vote(2, 0);
  await dVote1Tx.wait();
  console.log("Основатель 1 -> вариант 0, tx:", dVote1Tx.hash);

  const dVote2Tx = await dao.connect(founder2).vote(2, 2);
  await dVote2Tx.wait();
  console.log("Основатель 2 -> вариант 2, tx:", dVote2Tx.hash);

  await printProposal(dao, 2);
  console.log("Ожидание дедлайна (80 секунд)...");
  await new Promise((resolve) => setTimeout(resolve, 80000));

  const finalizeTx = await dao.connect(founder3).finalizeProposal(2);
  const finalizeReceipt = await finalizeTx.wait();
  console.log("Итоги подведены после дедлайна, tx:", finalizeTx.hash);
  console.log("Блок:", finalizeReceipt.blockNumber);
  console.log("Ссылка:", txLink(finalizeTx.hash));

  await printProposal(dao, 2);

  const demo = {
    contract: deployment.contract,
    proposal1: {
      createTx: createTx.hash,
      votes: [vote1Tx.hash, vote2Tx.hash, vote3Tx.hash],
    },
    transfer1: {
      createTx: transferTx.hash,
      approvals: [approve1Tx.hash, approve2Tx.hash],
      newFounder: newFounderAddress,
      amount: "100",
    },
    proposal2: {
      createTx: deadlineTx.hash,
      votes: [dVote1Tx.hash, dVote2Tx.hash],
      finalizeTx: finalizeTx.hash,
    },
    completedAt: new Date().toISOString(),
  };

  const demoFile = path.join(__dirname, "..", "deployments", "sepolia-demo.json");
  fs.writeFileSync(demoFile, JSON.stringify(demo, null, 2));
  console.log("\nДанные демонстрации сохранены в", demoFile);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
