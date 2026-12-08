// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/**
 * @title DAO
 * @notice Распределённая автономная организация (DAO) с голосованием
 *         пропорционально голосам учредителей и передачей голосов.
 *
 * Возможности:
 *   - при деплое голоса распределяются между учредителями;
 *   - учредители создают голосования с вариантами ответа;
 *   - каждый учредитель голосует одним вариантом, вес голоса равен его доле;
 *   - итоги подводятся автоматически после дедлайна или после голосования
 *     всех действующих учредителей;
 *   - учредитель может передать часть или все свои голоса новому учредителю,
 *     если за это проголосовало более 50% голосов учредителей.
 */
contract DAO {
    struct FounderInfo {
        bool isFounder;
        uint256 votes;
    }

    struct Proposal {
        string title;
        string[] options;
        uint256 deadline;
        uint256[] votesPerOption;
        uint256 totalVotesCast;
        uint256 votersCount;
        bool finalized;
        uint256 winningOption;
        mapping(address => bool) hasVoted;
        mapping(address => uint256) votedOption;
    }

    struct TransferRequest {
        address from;
        address to;
        uint256 amount;
        uint256 yesVotes;
        uint256 noVotes;
        bool executed;
        bool cancelled;
        mapping(address => bool) hasVoted;
    }

    /// @notice Список действующих учредителей.
    address[] public founders;

    /// @notice Информация об учредителе: является ли он учредителем и сколько у него голосов.
    mapping(address => FounderInfo) public founderInfo;

    /// @notice Суммарное количество голосов всех учредителей.
    uint256 public totalVotes;

    /// @notice Количество созданных голосований.
    uint256 public proposalCount;

    /// @notice Количество заявок на передачу голосов.
    uint256 public transferCount;

    mapping(uint256 => Proposal) private proposals;
    mapping(uint256 => TransferRequest) private transferRequests;

    event FounderAdded(address indexed founder, uint256 votes);
    event FounderRemoved(address indexed founder);
    event ProposalCreated(uint256 indexed proposalId, string title, uint256 deadline, uint256 optionsCount);
    event VoteCast(
        uint256 indexed proposalId,
        address indexed voter,
        uint256 indexed optionIndex,
        uint256 weight
    );
    event ProposalFinalized(
        uint256 indexed proposalId,
        uint256 winningOption,
        uint256 winningVotes,
        uint256 totalVotesCast
    );
    event TransferRequested(
        uint256 indexed requestId,
        address indexed from,
        address indexed to,
        uint256 amount
    );
    event TransferVoteCast(
        uint256 indexed requestId,
        address indexed voter,
        bool support,
        uint256 weight
    );
    event TransferCancelled(uint256 indexed requestId);
    event VotesTransferred(
        uint256 indexed requestId,
        address indexed from,
        address indexed to,
        uint256 amount
    );

    modifier onlyFounder() {
        require(founderInfo[msg.sender].isFounder, "DAO: caller is not a founder");
        _;
    }

    modifier proposalExists(uint256 proposalId) {
        require(proposalId > 0 && proposalId <= proposalCount, "DAO: unknown proposal");
        _;
    }

    modifier transferExists(uint256 requestId) {
        require(requestId > 0 && requestId <= transferCount, "DAO: unknown transfer request");
        _;
    }

    /**
     * @param initialFounders Адреса учредителей.
     * @param initialVotes Количество голосов каждого учредителя.
     */
    constructor(address[] memory initialFounders, uint256[] memory initialVotes) {
        require(initialFounders.length > 0, "DAO: no founders");
        require(initialFounders.length == initialVotes.length, "DAO: length mismatch");

        for (uint256 i = 0; i < initialFounders.length; i++) {
            address founder = initialFounders[i];
            uint256 votes = initialVotes[i];

            require(founder != address(0), "DAO: zero founder");
            require(!founderInfo[founder].isFounder, "DAO: duplicate founder");
            require(votes > 0, "DAO: zero votes");

            founderInfo[founder] = FounderInfo({isFounder: true, votes: votes});
            founders.push(founder);
            totalVotes += votes;

            emit FounderAdded(founder, votes);
        }
    }

    // ---------------------------------------------------------------------
    // Учредители
    // ---------------------------------------------------------------------

    /// @notice Количество действующих учредителей.
    function foundersCount() external view returns (uint256) {
        return founders.length;
    }

    /// @notice Голоса конкретного адреса.
    function votesOf(address account) external view returns (uint256) {
        return founderInfo[account].votes;
    }

    /// @notice Является ли адрес действующим учредителем.
    function isFounder(address account) external view returns (bool) {
        return founderInfo[account].isFounder;
    }

    // ---------------------------------------------------------------------
    // Голосования
    // ---------------------------------------------------------------------

    /**
     * @notice Создать голосование.
     * @param title Название голосования.
     * @param options Список вариантов (не меньше двух).
     * @param duration Длительность голосования в секундах.
     */
    function createProposal(
        string calldata title,
        string[] calldata options,
        uint256 duration
    ) external onlyFounder returns (uint256 proposalId) {
        require(bytes(title).length > 0, "DAO: empty title");
        require(options.length >= 2, "DAO: need at least two options");
        require(duration > 0, "DAO: zero duration");

        proposalId = ++proposalCount;
        Proposal storage proposal = proposals[proposalId];

        proposal.title = title;
        proposal.deadline = block.timestamp + duration;

        for (uint256 i = 0; i < options.length; i++) {
            proposal.options.push(options[i]);
            proposal.votesPerOption.push(0);
        }

        emit ProposalCreated(proposalId, title, proposal.deadline, options.length);
    }

    /**
     * @notice Проголосовать за один из вариантов. Вес голоса равен доле учредителя.
     *         После голосования последнего действующего учредителя итоги
     *         подводятся автоматически.
     */
    function vote(uint256 proposalId, uint256 optionIndex) external onlyFounder proposalExists(proposalId) {
        Proposal storage proposal = proposals[proposalId];

        require(!proposal.finalized, "DAO: proposal finalized");
        require(block.timestamp < proposal.deadline, "DAO: deadline passed");
        require(!proposal.hasVoted[msg.sender], "DAO: already voted");
        require(optionIndex < proposal.options.length, "DAO: invalid option");

        uint256 weight = founderInfo[msg.sender].votes;
        proposal.hasVoted[msg.sender] = true;
        proposal.votedOption[msg.sender] = optionIndex;
        proposal.votesPerOption[optionIndex] += weight;
        proposal.totalVotesCast += weight;
        proposal.votersCount++;

        emit VoteCast(proposalId, msg.sender, optionIndex, weight);

        // Автоматическое подведение итогов, когда проголосовали все
        // действующие учредители.
        if (_allFoundersVoted(proposal)) {
            _finalize(proposalId);
        }
    }

    /**
     * @notice Подвести итоги вручную. Доступно любому адресу после дедлайна
     *         или после голосования всех действующих учредителей.
     */
    function finalizeProposal(uint256 proposalId) external proposalExists(proposalId) {
        Proposal storage proposal = proposals[proposalId];
        require(!proposal.finalized, "DAO: proposal finalized");
        require(
            block.timestamp >= proposal.deadline || _allFoundersVoted(proposal),
            "DAO: voting is not finished"
        );
        _finalize(proposalId);
    }

    function _allFoundersVoted(Proposal storage proposal) internal view returns (bool) {
        uint256 length = founders.length;
        if (length == 0) {
            return false;
        }
        for (uint256 i = 0; i < length; i++) {
            if (!proposal.hasVoted[founders[i]]) {
                return false;
            }
        }
        return true;
    }

    function _finalize(uint256 proposalId) internal {
        Proposal storage proposal = proposals[proposalId];
        require(!proposal.finalized, "DAO: proposal finalized");

        uint256 winningOption = 0;
        uint256 winningVotes = 0;

        for (uint256 i = 0; i < proposal.votesPerOption.length; i++) {
            if (proposal.votesPerOption[i] > winningVotes) {
                winningVotes = proposal.votesPerOption[i];
                winningOption = i;
            }
        }

        proposal.finalized = true;
        proposal.winningOption = winningOption;

        emit ProposalFinalized(proposalId, winningOption, winningVotes, proposal.totalVotesCast);
    }

    /// @notice Проверить, голосовал ли адрес в конкретном голосовании.
    function hasVoted(uint256 proposalId, address account) external view returns (bool) {
        return proposals[proposalId].hasVoted[account];
    }

    /// @notice Вариант, за который проголосовал адрес (0, если не голосовал).
    function votedOptionOf(uint256 proposalId, address account) external view returns (uint256) {
        return proposals[proposalId].votedOption[account];
    }

    /// @notice Получить основные данные голосования.
    function getProposal(uint256 proposalId)
        external
        view
        proposalExists(proposalId)
        returns (
            string memory title,
            string[] memory options,
            uint256 deadline,
            uint256[] memory votesPerOption,
            uint256 totalVotesCast,
            uint256 votersCount,
            bool finalized,
            uint256 winningOption
        )
    {
        Proposal storage proposal = proposals[proposalId];
        return (
            proposal.title,
            proposal.options,
            proposal.deadline,
            proposal.votesPerOption,
            proposal.totalVotesCast,
            proposal.votersCount,
            proposal.finalized,
            proposal.winningOption
        );
    }

    /**
     * @notice Результаты голосования: голоса и проценты (в базисных пунктах,
     *         10000 = 100%) по каждому варианту.
     */
    function getResults(uint256 proposalId)
        external
        view
        proposalExists(proposalId)
        returns (
            string[] memory options,
            uint256[] memory votes,
            uint256[] memory percentages,
            uint256 totalVotesCast,
            uint256 winningOption,
            bool finalized
        )
    {
        Proposal storage proposal = proposals[proposalId];
        options = proposal.options;
        votes = proposal.votesPerOption;
        totalVotesCast = proposal.totalVotesCast;
        winningOption = proposal.winningOption;
        finalized = proposal.finalized;

        percentages = new uint256[](votes.length);
        if (totalVotesCast > 0) {
            for (uint256 i = 0; i < votes.length; i++) {
                percentages[i] = (votes[i] * 10000) / totalVotesCast;
            }
        }
    }

    // ---------------------------------------------------------------------
    // Передача голосов новому учредителю
    // ---------------------------------------------------------------------

    /**
     * @notice Создать заявку на передачу части или всех голосов новому учредителю.
     *         Заявку создаёт только сам учредитель, чьи голоса передаются.
     */
    function createTransferRequest(address to, uint256 amount)
        external
        onlyFounder
        returns (uint256 requestId)
    {
        require(to != address(0), "DAO: zero recipient");
        require(to != msg.sender, "DAO: recipient is sender");
        require(!founderInfo[to].isFounder, "DAO: recipient is already a founder");
        require(amount > 0, "DAO: zero amount");
        require(amount <= founderInfo[msg.sender].votes, "DAO: not enough votes");

        requestId = ++transferCount;
        TransferRequest storage request = transferRequests[requestId];
        request.from = msg.sender;
        request.to = to;
        request.amount = amount;

        emit TransferRequested(requestId, msg.sender, to, amount);
    }

    /**
     * @notice Проголосовать за или против передачи голосов.
     *         Инициатор передачи не голосует. Как только за передачу
     *         набирается более 50% голосов учредителей, она исполняется
     *         автоматически.
     */
    function voteTransfer(uint256 requestId, bool support)
        external
        onlyFounder
        transferExists(requestId)
    {
        TransferRequest storage request = transferRequests[requestId];

        require(!request.executed, "DAO: transfer executed");
        require(!request.cancelled, "DAO: transfer cancelled");
        require(msg.sender != request.from, "DAO: initiator cannot vote");
        require(!request.hasVoted[msg.sender], "DAO: already voted on transfer");

        uint256 weight = founderInfo[msg.sender].votes;
        request.hasVoted[msg.sender] = true;

        if (support) {
            request.yesVotes += weight;
        } else {
            request.noVotes += weight;
        }

        emit TransferVoteCast(requestId, msg.sender, support, weight);

        if (request.yesVotes * 2 > totalVotes) {
            _executeTransfer(requestId);
        }
    }

    /// @notice Отменить заявку может только её инициатор.
    function cancelTransfer(uint256 requestId) external transferExists(requestId) {
        TransferRequest storage request = transferRequests[requestId];
        require(msg.sender == request.from, "DAO: only initiator can cancel");
        require(!request.executed, "DAO: transfer executed");
        require(!request.cancelled, "DAO: transfer cancelled");

        request.cancelled = true;
        emit TransferCancelled(requestId);
    }

    function _executeTransfer(uint256 requestId) internal {
        TransferRequest storage request = transferRequests[requestId];
        require(!request.executed, "DAO: transfer executed");
        require(!request.cancelled, "DAO: transfer cancelled");
        require(request.amount <= founderInfo[request.from].votes, "DAO: not enough votes");
        require(!founderInfo[request.to].isFounder, "DAO: recipient is already a founder");

        request.executed = true;

        founderInfo[request.from].votes -= request.amount;
        founderInfo[request.to] = FounderInfo({isFounder: true, votes: request.amount});
        founders.push(request.to);

        // Если учредитель передал все голоса, он перестаёт быть учредителем.
        if (founderInfo[request.from].votes == 0) {
            _removeFounder(request.from);
        }

        emit VotesTransferred(requestId, request.from, request.to, request.amount);
    }

    function _removeFounder(address founder) internal {
        uint256 length = founders.length;
        for (uint256 i = 0; i < length; i++) {
            if (founders[i] == founder) {
                founders[i] = founders[length - 1];
                founders.pop();
                break;
            }
        }
        delete founderInfo[founder];
        emit FounderRemoved(founder);
    }

    /// @notice Данные заявки на передачу голосов.
    function getTransferRequest(uint256 requestId)
        external
        view
        transferExists(requestId)
        returns (
            address from,
            address to,
            uint256 amount,
            uint256 yesVotes,
            uint256 noVotes,
            bool executed,
            bool cancelled
        )
    {
        TransferRequest storage request = transferRequests[requestId];
        return (
            request.from,
            request.to,
            request.amount,
            request.yesVotes,
            request.noVotes,
            request.executed,
            request.cancelled
        );
    }

    /// @notice Голосовал ли адрес по заявке на передачу голосов.
    function hasVotedOnTransfer(uint256 requestId, address account) external view returns (bool) {
        return transferRequests[requestId].hasVoted[account];
    }
}
