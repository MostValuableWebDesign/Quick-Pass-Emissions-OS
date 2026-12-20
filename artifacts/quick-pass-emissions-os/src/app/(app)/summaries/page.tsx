import { RecordLink } from "@/components/record-link";
import Link from "next/link";
import { requireRole } from "@/lib/require-role";
import { summaryArchive } from "@/modules/automation/service";
import { Empty, PageHeader } from "@/components/shared";
import { Boundary, fmtInstant } from "@/components/phase5";
export default async function Summaries() {
  const user = await requireRole(["OWNER"]);
  const list = await summaryArchive(user.id);
  return (
    <>
      <PageHeader
        title="Archived operations reports"
        description="Read previously saved daily and weekly operations reports."
      />
      <Boundary>
        Each summary is a historical snapshot, not current figures or frozen
        books. For current state use{" "}
        <Link href="/dashboard#attention-heading">Needs attention</Link>.
      </Boundary>
      <section className="card">
        <div className="card-heading">
          <h2>Saved operations reports</h2>
          <span className="count">{list.length}</span>
        </div>
        {list.length === 0 ? (
          <Empty
            title="No archived operations reports"
            text="Previously generated operations reports appear here. Regular reporting is available through Daily owner email."
          />
        ) : (
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Saved operations reports"
          >
            <table>
              <caption className="sr-only">Saved operations reports</caption>
              <thead>
                <tr>
                  <th scope="col">Generated</th>
                  <th scope="col">Period (Eastern dates)</th>
                  <th scope="col">Snapshot</th>
                </tr>
              </thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.id}>
                    <td>{fmtInstant(s.generatedAt)}</td>
                    <td>
                      {s.periodStart} to {s.periodEnd}
                    </td>
                    <td>
                      <RecordLink
                        className="text-link"
                        href={`/summaries/${s.id}`}
                      >
                        Open snapshot
                      </RecordLink>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
