
// Repurchase commission (brochure page 29): % of the repurchase BV paid to each of 10 sponsor levels, nearest first.
export const REPURCHASE_LEVEL_RATES = [0.20, 0.10, 0.07, 0.05, 0.04, 0.03, 0.03, 0.03, 0.03, 0.03] as const;

export const COMMISSION_POLICY = {
  sponsorRate: 0.1,
};

export const RANKS = [
  { name: "Star",         leftTeam: 5,      rightTeam: 5,      leftBV: 50,       rightBV: 50       },
  { name: "Bronze",       leftTeam: 15,     rightTeam: 15,     leftBV: 150,      rightBV: 150      },
  { name: "Silver",       leftTeam: 50,     rightTeam: 50,     leftBV: 500,      rightBV: 500      },
  { name: "Gold",         leftTeam: 150,    rightTeam: 150,    leftBV: 1500,     rightBV: 1500     },
  { name: "Platinum",     leftTeam: 450,    rightTeam: 450,    leftBV: 4500,     rightBV: 4500     },
  { name: "Topaz",        leftTeam: 1000,   rightTeam: 1000,   leftBV: 10000,    rightBV: 10000    },
  { name: "Ruby Star",    leftTeam: 2000,   rightTeam: 2000,   leftBV: 20000,    rightBV: 20000    },
  { name: "Sapphire",     leftTeam: 4000,   rightTeam: 4000,   leftBV: 40000,    rightBV: 40000    },
  { name: "Star Sapphire",leftTeam: 8000,   rightTeam: 8000,   leftBV: 80000,    rightBV: 80000    },
  { name: "Diamond",      leftTeam: 20000,  rightTeam: 20000,  leftBV: 200000,   rightBV: 200000   },
  { name: "D. Diamond",   leftTeam: 40000,  rightTeam: 40000,  leftBV: 400000,   rightBV: 400000   },
  { name: "Crown",        leftTeam: 80000,  rightTeam: 80000,  leftBV: 800000,   rightBV: 800000   },
  { name: "King",         leftTeam: 160000, rightTeam: 160000, leftBV: 1600000,  rightBV: 1600000  },
  { name: "Royal King",   leftTeam: 240000, rightTeam: 240000, leftBV: 2400000,  rightBV: 2400000  },
  { name: "Kohinoor",     leftTeam: 480000, rightTeam: 480000, leftBV: 4800000,  rightBV: 4800000  },
];
