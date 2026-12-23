import { randomUUID } from "node:crypto";
import {
  SyntheticBroker,
  type Member,
  type Station,
  type Account,
} from "./connections";
import { Dispatcher } from "./dispatch";

export function fixture() {
  let time = 0;
  const now = () => time;
  const members = new Map<string, Member>([
    ["alice", { business: "alpha", owner: true, active: true, stations: [] }],
    ["bob", { business: "beta", owner: true, active: true, stations: [] }],
    [
      "manager",
      { business: "alpha", owner: false, active: true, stations: ["south"] },
    ],
    [
      "legacy",
      { business: "quick-pass", owner: true, active: true, stations: [] },
    ],
  ]);
  const stations: Station[] = [
    {
      business: "alpha",
      id: "north",
      number: "GA100001",
      analyzer: "A1",
      certificates: true,
      verifiedUntil: 500,
    },
    {
      business: "alpha",
      id: "south",
      number: "GA100002",
      analyzer: "A2",
      certificates: false,
      verifiedUntil: 500,
    },
    {
      business: "beta",
      id: "east",
      number: "GA200001",
      analyzer: "B1",
      certificates: true,
      verifiedUntil: 500,
    },
    {
      business: "quick-pass",
      id: "original",
      number: "GA300001",
      analyzer: "Q1",
      certificates: true,
      verifiedUntil: 500,
    },
  ];
  const accounts = new Map<string, Account>();
  function issue(business: string, offset: number) {
    const token = randomUUID();
    accounts.set(token, {
      business,
      expires: 300,
      permitUntil: 400,
      grants: stations
        .filter((s) => s.business === business)
        .map(({ number, analyzer }, i) => ({
          number,
          analyzer,
          reading: offset + i,
        })),
    });
    return token;
  }
  const a = issue("alpha", 10),
    b = issue("beta", 20),
    replacement = issue("alpha", 30);
  const broker = new SyntheticBroker(members, stations, accounts, now);
  const jobs = new Dispatcher(broker, now);
  const connectA = () => broker.connect("alice", ["north", "south"], a);
  const connectB = () => broker.connect("bob", ["east"], b);
  return {
    broker,
    members,
    stations,
    accounts,
    a,
    b,
    replacement,
    issue,
    connectA,
    connectB,
    jobs,
    at: (n: number) => {
      time = n;
    },
  };
}
