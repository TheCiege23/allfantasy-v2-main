/** Shared answers for the public format guide and the league rules tab. */
export const SALARY_CAP_FAQ = [
  {
    "q": "What is a contract dynasty league?",
    "a": "Players carry a salary and a contract term from season to season. Salaries and dead money use cap space. When a deal reaches its last year, plan whether to retain the player or let the contract expire."
  },
  {
    "q": "Which sports and drafts can I use?",
    "a": "Salary Cap is available for NFL, NBA, MLB, NHL, college football, college basketball, and soccer. Auction is the default. Snake, Offline, and Auto use draft-slot salaries. In Offline, the commissioner records the picks. In Auto, the computer makes the picks."
  },
  {
    "q": "How much can I spend at the startup auction?",
    "a": "The default football example starts at $250. A $50 reserve leaves $200 available for the startup auction. The reserve becomes available after the draft. Defaults vary by sport and by league."
  },
  {
    "q": "How do rookie contracts work?",
    "a": "Draft-slot salaries generally decline as the draft advances. Rookie contracts typically start at three years. Check Contracts for the actual salary and seasons remaining. If your league turns on rookie options, you can keep a drafted rookie one season past the rookie contract at the current salary plus yearly cap growth."
  },
  {
    "q": "What is dead money?",
    "a": "Unless your league changes it, an active-roster cut leaves the full salary on the cap for the current season. By default, each later contract year costs 25% of the salary, combined into one charge for next season. Both charges round up. A $20 player with three seasons left costs $20 this season and $10 next season. By default, a practice-squad cut costs 25% this season and $0 next season."
  },
  {
    "q": "How do waivers and free-agent signings use the cap?",
    "a": "A winning waiver bid sets the salary, subject to the league minimum. You can offer more seasons with the bid, and some leagues take a discount off the salary for each extra season. The highest bid still wins. An immediate free-agent pickup uses the minimum salary and the shortest contract. Either way, you need enough cap space after any cut charge."
  },
  {
    "q": "Do practice-squad players count against the cap?",
    "a": "They count in full unless your commissioner sets a lower practice-squad charge in Cap rules. The lower charge covers the current season only. Moving the player to your active roster brings back the full salary, so it has to fit under the cap."
  },
  {
    "q": "Can unused cap space roll forward?",
    "a": "When rollover is enabled, unused cap space can carry forward up to the limit in Cap rules. The next cap also reflects any configured annual growth."
  },
  {
    "q": "What happens if my trade puts a team over the cap?",
    "a": "The trade fails the cap check and cannot settle. The check includes both teams and future contract years. The cap engine applies no separate fine or points penalty. Check your league’s written rules for any commissioner penalties."
  },
  {
    "q": "How does a franchise tag work?",
    "a": "Tags are off by default. When enabled and the offseason window is open, a team can tag one expiring player for the next season. The salary is the greater of the average of the eight highest current salaries at that position or the player’s current salary with the league’s annual cap increase. The tag follows the player in a trade."
  },
  {
    "q": "Can I extend a tagged player?",
    "a": "Yes, if extensions are on. A tagged player is in his final contract season, so you can add 1 to 3 seasons (never past the league’s longest contract). Each team gets one extension per season, and the new salary must fit under the cap in every season it covers."
  },
  {
    "q": "How does restricted free agency work?",
    "a": "It is off by default. When it is on and the season is over, you can tender a player whose contract is ending. That keeps the player for next season at a small raise. Any other team can offer a higher salary. You then match the offer, or let the player go and take that team’s rookie pick. If you do not answer by the deadline, the player moves. Offers must fit under the cap in every season they cover."
  },
  {
    "q": "What happens if I’m over the cap?",
    "a": "While your team is over the cap, any move that adds salary is refused: waiver claims, free-agent pickups, extensions and trades that leave you over in any contract year. Cut or trade salary to get back under. AllFantasy does not take away points or charge a fine. Your commissioner may add a written penalty in the league rules."
  },
  {
    "q": "What can I ask Chimmy?",
    "a": "Open Chimmy with your league selected. Try “How many seasons does [player] have left?”, “If I send [player] for [player], will I be over the cap?”, or “What happens if I’m over the cap?” Chimmy uses stored contracts and verified trade cap results when available."
  }
]
