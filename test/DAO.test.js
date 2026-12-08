const { expect } = require("chai");
const { ethers, network } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

describe("DAO", function () {
  const INITIAL_VOTES = [400n, 350n, 250n];

  let dao;
  let deployer;
  let alice;
  let bob;
  let carol;

  async function deployDao() {
    [deployer, alice, bob, carol] = await ethers.getSigners();
    const DAO = await ethers.getContractFactory("DAO");
    dao = await DAO.deploy(
      [deployer.address, alice.address, bob.address],
      INITIAL_VOTES
    );
    await dao.waitForDeployment();
  }

  async function createDefaultProposal(duration = 3600) {
    return dao.createProposal(
      "Выбор направления развития DAO",
      ["Вариант A", "Вариант B", "Вариант C"],
      duration
    );
  }

  beforeEach(async () => {
    await deployDao();
  });

  describe("Деплой и раздача голосов", function () {
    it("распределяет голоса между учредителями", async function () {
      expect(await dao.totalVotes()).to.equal(1000n);
      expect(await dao.foundersCount()).to.equal(3n);

      expect(await dao.founders(0)).to.equal(deployer.address);
      expect(await dao.founders(1)).to.equal(alice.address);
      expect(await dao.founders(2)).to.equal(bob.address);

      expect(await dao.votesOf(deployer.address)).to.equal(400n);
      expect(await dao.votesOf(alice.address)).to.equal(350n);
      expect(await dao.votesOf(bob.address)).to.equal(250n);

      expect(await dao.isFounder(deployer.address)).to.equal(true);
      expect(await dao.isFounder(carol.address)).to.equal(false);
    });

    it("не допускает дубликаты, нулевые адреса и нулевые голоса", async function () {
      const DAO = await ethers.getContractFactory("DAO");

      await expect(
        DAO.deploy([deployer.address, deployer.address], [10n, 10n])
      ).to.be.revertedWith("DAO: duplicate founder");

      await expect(
        DAO.deploy([ethers.ZeroAddress], [10n])
      ).to.be.revertedWith("DAO: zero founder");

      await expect(
        DAO.deploy([deployer.address], [0n])
      ).to.be.revertedWith("DAO: zero votes");

      await expect(
        DAO.deploy([deployer.address, alice.address], [10n])
      ).to.be.revertedWith("DAO: length mismatch");
    });
  });

  describe("Создание голосований", function () {
    it("создаёт голосование учредителем", async function () {
      await expect(createDefaultProposal())
        .to.emit(dao, "ProposalCreated")
        .withArgs(1n, "Выбор направления развития DAO", anyValue, 3n);

      expect(await dao.proposalCount()).to.equal(1n);

      const proposal = await dao.getProposal(1n);
      expect(proposal.title).to.equal("Выбор направления развития DAO");
      expect(proposal.options).to.deep.equal(["Вариант A", "Вариант B", "Вариант C"]);
      expect(proposal.votesPerOption).to.deep.equal([0n, 0n, 0n]);
      expect(proposal.finalized).to.equal(false);
    });

    it("запрещает создавать голосование не учредителю", async function () {
      await expect(
        dao
          .connect(carol)
          .createProposal("Чужое голосование", ["Да", "Нет"], 3600)
      ).to.be.revertedWith("DAO: caller is not a founder");
    });

    it("проверяет корректность параметров", async function () {
      await expect(
        dao.createProposal("", ["Да", "Нет"], 3600)
      ).to.be.revertedWith("DAO: empty title");

      await expect(
        dao.createProposal("Один вариант", ["Да"], 3600)
      ).to.be.revertedWith("DAO: need at least two options");

      await expect(
        dao.createProposal("Нулевой срок", ["Да", "Нет"], 0)
      ).to.be.revertedWith("DAO: zero duration");
    });
  });

  describe("Голосование и автоматическое подведение итогов", function () {
    it("учитывает вес голоса каждого учредителя", async function () {
      await createDefaultProposal();

      await expect(dao.vote(1n, 1n))
        .to.emit(dao, "VoteCast")
        .withArgs(1n, deployer.address, 1n, 400n);

      await dao.connect(alice).vote(1n, 1n);
      await dao.connect(bob).vote(1n, 1n);

      const proposal = await dao.getProposal(1n);
      expect(proposal.votesPerOption).to.deep.equal([0n, 1000n, 0n]);
      expect(proposal.totalVotesCast).to.equal(1000n);
      expect(proposal.votersCount).to.equal(3n);
      expect(proposal.finalized).to.equal(true);
      expect(proposal.winningOption).to.equal(1n);

      const results = await dao.getResults(1n);
      expect(results.options).to.deep.equal(["Вариант A", "Вариант B", "Вариант C"]);
      expect(results.votes).to.deep.equal([0n, 1000n, 0n]);
      expect(results.percentages).to.deep.equal([0n, 10000n, 0n]);
    });

    it("подводит итоги автоматически после голосования всех учредителей", async function () {
      await createDefaultProposal();

      await dao.vote(1n, 0n);
      await dao.connect(alice).vote(1n, 1n);

      // После первых двух голосов итоги ещё не подведены.
      expect((await dao.getProposal(1n)).finalized).to.equal(false);

      await expect(dao.connect(bob).vote(1n, 1n))
        .to.emit(dao, "ProposalFinalized")
        .withArgs(1n, 1n, 600n, 1000n);

      const proposal = await dao.getProposal(1n);
      expect(proposal.finalized).to.equal(true);
      expect(proposal.votesPerOption).to.deep.equal([400n, 600n, 0n]);
      expect(proposal.winningOption).to.equal(1n);
    });

    it("запрещает повторное голосование и голосование не учредителем", async function () {
      await createDefaultProposal();

      await dao.vote(1n, 0n);

      await expect(dao.vote(1n, 1n)).to.be.revertedWith("DAO: already voted");
      await expect(
        dao.connect(carol).vote(1n, 0n)
      ).to.be.revertedWith("DAO: caller is not a founder");
    });

    it("запрещает недопустимый вариант", async function () {
      await createDefaultProposal();

      await expect(dao.vote(1n, 3n)).to.be.revertedWith("DAO: invalid option");
    });

    it("не даёт голосовать после дедлайна и позволяет подвести итоги", async function () {
      await createDefaultProposal(100);
      await dao.vote(1n, 0n);

      await time.increase(101);

      await expect(dao.connect(alice).vote(1n, 1n)).to.be.revertedWith(
        "DAO: deadline passed"
      );

      await expect(dao.connect(carol).finalizeProposal(1n))
        .to.emit(dao, "ProposalFinalized")
        .withArgs(1n, 0n, 400n, 400n);

      const proposal = await dao.getProposal(1n);
      expect(proposal.finalized).to.equal(true);
      expect(proposal.winningOption).to.equal(0n);
    });

    it("не позволяет подвести итоги до дедлайна, пока голосовали не все", async function () {
      await createDefaultProposal(3600);
      await dao.vote(1n, 0n);

      await expect(dao.finalizeProposal(1n)).to.be.revertedWith(
        "DAO: voting is not finished"
      );
    });

    it("при равенстве голосов выбирает вариант с меньшим индексом", async function () {
      const DAO = await ethers.getContractFactory("DAO");
      const equalDao = await DAO.deploy(
        [deployer.address, alice.address],
        [500n, 500n]
      );
      await equalDao.waitForDeployment();

      await equalDao.createProposal("Ничья", ["Первый", "Второй"], 3600);
      await equalDao.vote(1n, 0n);
      await equalDao.connect(alice).vote(1n, 1n);

      const proposal = await equalDao.getProposal(1n);
      expect(proposal.finalized).to.equal(true);
      expect(proposal.votesPerOption).to.deep.equal([500n, 500n]);
      expect(proposal.winningOption).to.equal(0n);
    });

    it("возвращает проценты пропорционально поданным голосам", async function () {
      await createDefaultProposal();

      await dao.vote(1n, 0n); // 400
      await dao.connect(alice).vote(1n, 1n); // 350
      await dao.connect(bob).vote(1n, 2n); // 250

      const results = await dao.getResults(1n);
      expect(results.totalVotesCast).to.equal(1000n);
      expect(results.votes).to.deep.equal([400n, 350n, 250n]);
      expect(results.percentages).to.deep.equal([4000n, 3500n, 2500n]);
      expect(results.winningOption).to.equal(0n);
      expect(results.finalized).to.equal(true);
    });
  });

  describe("Передача голосов новому учредителю", function () {
    it("создаёт заявку на передачу части голосов", async function () {
      await expect(dao.createTransferRequest(carol.address, 100n))
        .to.emit(dao, "TransferRequested")
        .withArgs(1n, deployer.address, carol.address, 100n);

      expect(await dao.transferCount()).to.equal(1n);

      const request = await dao.getTransferRequest(1n);
      expect(request.from).to.equal(deployer.address);
      expect(request.to).to.equal(carol.address);
      expect(request.amount).to.equal(100n);
      expect(request.yesVotes).to.equal(0n);
      expect(request.noVotes).to.equal(0n);
      expect(request.executed).to.equal(false);
      expect(request.cancelled).to.equal(false);
    });

    it("проверяет параметры заявки", async function () {
      await expect(
        dao.createTransferRequest(ethers.ZeroAddress, 10n)
      ).to.be.revertedWith("DAO: zero recipient");

      await expect(
        dao.createTransferRequest(alice.address, 10n)
      ).to.be.revertedWith("DAO: recipient is already a founder");

      await expect(
        dao.createTransferRequest(carol.address, 0n)
      ).to.be.revertedWith("DAO: zero amount");

      await expect(
        dao.createTransferRequest(carol.address, 401n)
      ).to.be.revertedWith("DAO: not enough votes");

      await expect(
        dao
          .connect(carol)
          .createTransferRequest(alice.address, 10n)
      ).to.be.revertedWith("DAO: caller is not a founder");
    });

    it("исполняет передачу при согласии более 50% голосов", async function () {
      await dao.createTransferRequest(carol.address, 100n);

      // Инициатор передачи не может голосовать за собственную заявку.
      await expect(
        dao.voteTransfer(1n, true)
      ).to.be.revertedWith("DAO: initiator cannot vote");

      // 350 голосов — это ещё не более 50% от 1000.
      await dao.connect(alice).voteTransfer(1n, true);

      let request = await dao.getTransferRequest(1n);
      expect(request.yesVotes).to.equal(350n);
      expect(request.executed).to.equal(false);

      // 350 + 250 = 600 > 500, передача исполняется автоматически.
      await expect(dao.connect(bob).voteTransfer(1n, true))
        .to.emit(dao, "VotesTransferred")
        .withArgs(1n, deployer.address, carol.address, 100n);

      request = await dao.getTransferRequest(1n);
      expect(request.executed).to.equal(true);
      expect(request.yesVotes).to.equal(600n);

      expect(await dao.votesOf(deployer.address)).to.equal(300n);
      expect(await dao.votesOf(carol.address)).to.equal(100n);
      expect(await dao.totalVotes()).to.equal(1000n);
      expect(await dao.foundersCount()).to.equal(4n);
      expect(await dao.isFounder(carol.address)).to.equal(true);
    });

    it("при передаче всех голосов учредитель исключается из DAO", async function () {
      await dao.createTransferRequest(carol.address, 400n);

      await dao.connect(alice).voteTransfer(1n, true);
      await expect(dao.connect(bob).voteTransfer(1n, true))
        .to.emit(dao, "FounderRemoved")
        .withArgs(deployer.address);

      expect(await dao.isFounder(deployer.address)).to.equal(false);
      expect(await dao.votesOf(deployer.address)).to.equal(0n);
      expect(await dao.votesOf(carol.address)).to.equal(400n);
      expect(await dao.foundersCount()).to.equal(3n);
      expect(await dao.totalVotes()).to.equal(1000n);

      const currentFounders = [];
      for (let i = 0; i < 3; i++) {
        currentFounders.push(await dao.founders(i));
      }
      expect(currentFounders).to.deep.equal([
        carol.address,
        alice.address,
        bob.address,
      ]);
    });

    it("не исполняет передачу, если одобрено не более 50% голосов", async function () {
      await dao.createTransferRequest(carol.address, 100n);

      await dao.connect(alice).voteTransfer(1n, true); // 350
      await dao.connect(bob).voteTransfer(1n, false); // 250

      const request = await dao.getTransferRequest(1n);
      expect(request.executed).to.equal(false);
      expect(request.yesVotes).to.equal(350n);
      expect(request.noVotes).to.equal(250n);
      expect(await dao.isFounder(carol.address)).to.equal(false);
    });

    it("не исполняет передачу при ровно 50% голосов", async function () {
      const DAO = await ethers.getContractFactory("DAO");
      const equalDao = await DAO.deploy(
        [deployer.address, alice.address],
        [500n, 500n]
      );
      await equalDao.waitForDeployment();

      await equalDao.createTransferRequest(carol.address, 100n);
      await equalDao.connect(alice).voteTransfer(1n, true);

      const request = await equalDao.getTransferRequest(1n);
      expect(request.yesVotes).to.equal(500n);
      expect(request.executed).to.equal(false);
    });

    it("запрещает повторное голосование и голосование после исполнения", async function () {
      await dao.createTransferRequest(carol.address, 100n);

      await dao.connect(alice).voteTransfer(1n, true);

      await expect(
        dao.connect(alice).voteTransfer(1n, false)
      ).to.be.revertedWith("DAO: already voted on transfer");

      await dao.connect(bob).voteTransfer(1n, true);

      await expect(
        dao.connect(alice).voteTransfer(1n, true)
      ).to.be.revertedWith("DAO: transfer executed");
    });

    it("позволяет инициатору отменить заявку", async function () {
      await dao.createTransferRequest(carol.address, 100n);

      await expect(dao.cancelTransfer(1n))
        .to.emit(dao, "TransferCancelled")
        .withArgs(1n);

      await expect(
        dao.connect(alice).voteTransfer(1n, true)
      ).to.be.revertedWith("DAO: transfer cancelled");

      await expect(
        dao.connect(alice).cancelTransfer(1n)
      ).to.be.revertedWith("DAO: only initiator can cancel");
    });
  });
});

// Chai-помощник для проверки любого значения в withArgs.
const anyValue = require("@nomicfoundation/hardhat-chai-matchers/withArgs").anyValue;
