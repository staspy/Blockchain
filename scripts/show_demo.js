const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

function percent(part, total) {
  if (total === 0n) return "0.00";
  return (Number(part) * 100 / Number(total)).toFixed(2);
}

async function printProposal(dao, proposalId) {
  const proposal = await dao.getProposal(proposalId);
  const results = await dao.getResults(proposalId);

  console.log(`\nГолосование #${proposalId}: ${proposal.title}`);
  console.log("  Статус:", proposal.finalized ? "итоги подведены" : "идёт голосование");
  console.log("  Проголосовало учредителей:", proposal.votersCount.toString());
  console.log("  Суммарный вес голосов:", proposal.totalVotesCast.toString());
  proposal.options.forEach((option, index) => {
    console.log(
      `  [${index}] ${option}: ${proposal.votesPerOption[index]} голосов ` +
        `(${percent(proposal.votesPerOption[index], proposal.totalVotesCast)}%)`
    );
  });
  if (proposal.finalized) {
    console.log(`  Победитель: [${proposal.winningOption}] ${proposal.options[Number(proposal.winningOption)]}`);
  }
}

async function main() {
  const deployment = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "deployments", "sepolia.json"), "utf8")
  );
  const demo = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "deployments", "sepolia-demo.json"), "utf8")
  );
  const dao = await hre.ethers.getContractAt("DAO", deployment.contract);
  const part = process.env.SHOW_PART || "all";

  console.log("=== Результаты работы DAO в Sepolia (чтение из блокчейна) ===");
  console.log("Контракт:", deployment.contract);
  console.log("Деплой tx:", deployment.deployTx);
  console.log("Etherscan:", `https://sepolia.etherscan.io/address/${deployment.contract}`);

  if (part !== "2") {
    await printProposal(dao, 1);
    console.log("\nГолосование #1, транзакции:");
    console.log("  создание:", demo.proposal1.createTx);
    demo.proposal1.votes.forEach((hash, index) => {
      console.log(`  голос ${index + 1}:`, hash);
    });
  }

  if (part !== "1") {
    const request = await dao.getTransferRequest(1);
    console.log("\nЗаявка на передачу голосов #1:");
    console.log("  от:", request.from);
    console.log("  новому учредителю:", request.to);
    console.log("  количество голосов:", request.amount.toString());
    console.log("  голосов ЗА:", request.yesVotes.toString());
    console.log("  голосов ПРОТИВ:", request.noVotes.toString());
    console.log("  исполнена:", request.executed);
    console.log("  голоса инициатора после передачи:", (await dao.votesOf(request.from)).toString());
    console.log("  голоса нового учредителя:", (await dao.votesOf(request.to)).toString());
    console.log("  всего учредителей:", (await dao.foundersCount()).toString());
    console.log("  всего голосов:", (await dao.totalVotes()).toString());
    console.log("  транзакции:");
    console.log("    заявка:", demo.transfer1.createTx);
    demo.transfer1.approvals.forEach((hash, index) => {
      console.log(`    одобрение ${index + 1}:`, hash);
    });

    await printProposal(dao, 2);
    console.log("\nГолосование #2, транзакции:");
    console.log("  создание:", demo.proposal2.createTx);
    demo.proposal2.votes.forEach((hash, index) => {
      console.log(`  голос ${index + 1}:`, hash);
    });
    console.log("  подведение итогов:", demo.proposal2.finalizeTx);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
