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
        title="Consolidated summary archive"
        description="Immutable snapshots captured when each scheduled summary ran."
      />
      <Boundary>
        Each summary is a historical snapshot, not current figures or frozen
        books. For current state use{" "}
        <Link href="/dashboard#attention-heading">Needs attention</Link>.
      </Boundary>
      <section className="card">
        <div className="card-heading">
          <h2>Saved summaries</h2>
          <span className="count">{list.length}</span>
        </div>
        {list.length === 0 ? (
          <Empty
            title="No summaries yet"
            text="Summaries appear after an active schedule runs. Open Automated Schedules in Settings to review job history."
          />
        ) : (
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Saved summaries"
          >
            <table>
              <caption className="sr-only">Saved summaries</caption>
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
