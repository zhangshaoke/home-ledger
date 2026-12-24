/** Every threshold of the findings, with its reason. Shares are fractions. */
export const limits = {
  /** Months looked at. Half a year evens out quarterly bills and is still recent. */
  window: 6,
  /** Fewer complete months say nothing about a usual month. */
  minMonths: 3,
  /** A wallet statement without rows in the last week of a month still covers that month. */
  quietDays: 7,
  /** A month without a single row between two months with this many rows is a missing statement. */
  holeRows: 5,
  /** A statement source that stopped this long ago is no longer in use and does not hold back the months. */
  endedMonths: 4,

  /** A single payment of half a usual month that comes in no other month in a similar size is a one-off. A higher rent is still rent. */
  oneOff: { share: 0.5, similar: 0.4 },

  /** Three to six months of spending is the usual reserve. https://www.finra.org/investors/personal-finance/start-emergency-fund */
  reserveLowMonths: 3,
  /** Twice the upper end of the usual reserve is far more than emergencies need. */
  reserveHighMonths: 12,
  /** Above the upper end of the usual reserve, money on a card that pays next to no interest has no purpose there. */
  bankMonths: 6,
  /** Own rule: above two years the exact number of months tells nothing more. */
  manyMonths: 24,
  /** Own rule: cash for the next purchases stays below a twentieth of the assets. */
  brokerShare: 0.05,
  /** Own rule: a bill above half of the ready money leaves little for the month after it. */
  cardDebtShare: 0.5,

  /** Weight says little while the investments are a small part of the assets. */
  investedShare: 0.1,
  /** 10% to 20% in one stock is the range from which advisers call a portfolio concentrated.
   * https://www.raymondjames.com/sfplanninggroup/resources/2026/06/10/concentrated-equity-risk-is-it-time-to-break-your-concentration */
  singleStockShare: 0.2,
  /** Own rule: a fund spreads its money itself, so it may weigh twice as much as a stock. */
  singleFundShare: 0.4,
  /** Own rule: above this one type decides the result of all investments. */
  typeShare: 0.7,
  /** Own rule: below this share of the investments, a second fund with the same target does not matter. */
  sameIndexShare: 0.05,

  /** Chinese banks may lend only while housing takes at most half of the income. https://finance.eastmoney.com/a/202608293859101928.html */
  housingShare: 0.5,
  /** The target for the savings rate is the owner's own setting. A drop of ten points in half a year is more than noise. */
  savingsDrop: 0.1,
  /** Own rule: a third more than usual, at least a twentieth of all spending, and enough to matter beside the usual income. */
  category: { growth: 0.3, share: 0.05, income: 0.02 },
  /** Own rule: subscriptions and other fixed charges above a tenth of the spending are worth a look. */
  recurringShare: 0.1,
  /** Charges of the same size differ by rounding and exchange rates only. A twentieth more is a new price. */
  charge: { months: 4, same: 0.02, dearer: 0.05 },
  /** Deposits that ended in the last two months, when at least a month of spending came back and was not put away again. */
  deposit: { days: 60, months: 1 },

  /** A hidden point comes back when one of its ratios moved by a quarter. */
  dismissed: 0.25,
  /** The AI is asked again when a ratio moved by a tenth. */
  noticeable: 0.1,
}
