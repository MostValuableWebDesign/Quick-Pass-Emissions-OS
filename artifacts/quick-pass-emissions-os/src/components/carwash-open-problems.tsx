import Link from "next/link";
import { RecordLink } from "@/components/record-link";
import {
  reportedCustomerImpact,
  type readCarwashProblems,
} from "@/modules/maintenance/carwash-problems";

export function CarwashOpenProblems({
  data,
  managerHome = false,
}: {
  data: Awaited<ReturnType<typeof readCarwashProblems>>;
  managerHome?: boolean;
}) {
  return (
    <section className="card space-top" aria-labelledby="carwash-problems-heading">
      <div className="card-heading">
        <div>
          <h2 id="carwash-problems-heading">
            {managerHome ? "Car Wash · open issues" : "Open problems & repairs"}
          </h2>
          <p className="muted">{data.total} open reports · includes work awaiting review</p>
        </div>
        <Link className="button button-primary" href="/carwash#report-problem">
          Report a problem
        </Link>
      </div>
      {data.tickets.length ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Bay / equipment</th>
                <th>Issue</th>
                <th>Customer impact</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.tickets.map((ticket) => (
                <tr key={ticket.id}>
                  <td>
                    {ticket.bay?.identifier ??
                      ticket.equipment?.bay?.identifier ??
                      "Shared equipment · no bay assigned"}
                    {ticket.equipment && <small>{ticket.equipment.name}</small>}
                  </td>
                  <td>
                    <RecordLink href={`/maintenance/${ticket.id}`}>{ticket.title}</RecordLink>
                    <small>
                      Target {ticket.targetDate} · {ticket.priority.toLowerCase()}
                    </small>
                  </td>
                  <td>{reportedCustomerImpact(ticket.description)}</td>
                  <td>
                    <span className="badge neutral">
                      {ticket.status.toLowerCase().replaceAll("_", " ")}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="card-body">No open issues reported.</p>
      )}
      <div className="card-body muted">
        {data.total > data.tickets.length && (
          <p>
            Showing the first {data.tickets.length} reports.{" "}
            <Link href="/maintenance">Open the maintenance register</Link> for the latest records.
          </p>
        )}
        {data.configuredBays < 6 && (
          <p>
            Bay setup is incomplete: {data.configuredBays} of 6 existing physical bays configured.
            No bays have been added automatically.
          </p>
        )}
        {data.unknownBays > 0 && (
          <p>{data.unknownBays} configured bays have an unknown recorded condition.</p>
        )}
        <p>
          No report is not confirmation that a bay is working. No daily “all good” update is
          required.
        </p>
        {managerHome && <Link href="/carwash">Open Car Wash</Link>}
      </div>
    </section>
  );
}
