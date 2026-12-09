import { currentUser } from "@/lib/access";
import Link from "next/link";
import { formatDate } from "@/lib/time";
import { registry } from "@/modules/maintenance/service";
import { PageHeader } from "@/components/shared";
import { ActionForm, Field } from "@/components/action-form";
import { DemoNotice, RecordId, TextField, Reason, SelectField } from "@/components/phase3";
import { saveEquipment, equipmentDowntime } from "@/app/phase3-actions";
type Data = Awaited<ReturnType<typeof registry>>;
function EquipmentForm({ data, e }: { data: Data; e?: Data["equipment"][number] }) {
  return (
    <ActionForm action={saveEquipment} submit={e ? "Update equipment" : "Register equipment"}>
      <RecordId id={e?.id} version={e?.version} />
      <TextField label="Equipment name" name="name" value={e?.name} />
      <Field label="Equipment category">
        <select name="category" defaultValue={e?.category}>
          {["ANALYZER", "KIOSK", "PROPERTY", "OTHER"].map((c) => (
            <option key={c} value={c}>
              {c.toLowerCase().replaceAll("_", " ")}
            </option>
          ))}
        </select>
      </Field>
      <input type="hidden" name="bayId" value="" />
      <Field label="Station (optional)">
        <select name="stationId" defaultValue={e?.stationId ?? ""}>
          <option value="">Shared / not assigned</option>
          {data.stations.map((station) => (
            <option value={station.id} key={station.id}>
              {station.name}
            </option>
          ))}
        </select>
      </Field>
      <TextField
        name="manufacturer"
        label="Manufacturer"
        value={e?.manufacturer}
        required={false}
      />
      <TextField name="model" label="Model" value={e?.model} required={false} />
      <TextField name="serial" label="Serial number" value={e?.serial} required={false} />
      <SelectField
        name="vendorId"
        label="Service vendor"
        options={data.vendors.filter((v) => v.active)}
        value={e?.vendorId}
      />
      <TextField name="notes" label="Equipment notes" value={e?.notes} required={false} area />
    </ActionForm>
  );
}
export default async function Equipment() {
  const actor = await currentUser(),
    data = await registry(actor.id, "equipment");
  return (
    <>
      <PageHeader
        title="Equipment registry"
        description="Bay equipment, analyzer, kiosk, drain pits, and property assets."
      />
      <DemoNotice demo={data.demo} />
      <section className="card card-body">
        <h2>Register an asset</h2>
        <EquipmentForm data={data} />
      </section>
      <div className="two-columns space-top">
        {data.equipment.map((e) => {
          const down = e.downtime.find((d) => !d.endedAt);
          return (
            <section className="card card-body" key={e.id}>
              <h2>{e.name}</h2>
              <p>
                <Link href="/vendors">Service &amp; Support</Link>
              </p>
              {e.vendorId && (
                <p>
                  Primary vendor:{" "}
                  <Link href={`/vendors/${e.vendorId}`}>
                    {data.vendors.find((v) => v.id === e.vendorId)?.name ?? "Provider"}
                  </Link>
                </p>
              )}
              {e.supportAssociations.map(({ vendor: p }) => (
                <p key={p.id}>
                  <Link href={`/vendors/${p.id}`}>{p.name}</Link>
                  {!p.active && " · archived"}
                </p>
              ))}
              <p>
                {e.station?.name ?? e.bay?.identifier ?? "Shared / property"} ·{" "}
                {e.active ? (down ? "Downtime ongoing" : "No open downtime recorded") : "Archived"}
              </p>
              {(e.manufacturer || e.model || e.serial) && (
                <p className="muted">
                  {[e.manufacturer, e.model, e.serial && `Serial ${e.serial}`]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              <details>
                <summary>Edit equipment</summary>
                <EquipmentForm data={data} e={e} />
              </details>
              {e.active && (
                <ActionForm
                  action={equipmentDowntime}
                  submit={down ? "End equipment downtime" : "Start equipment downtime"}
                >
                  <RecordId id={e.id} version={e.version} />
                  <input type="hidden" name="decision" value={down ? "END" : "START"} />
                  <Reason label={down ? "Return-to-service verification" : "Outage reason"} />
                </ActionForm>
              )}
              <details className="space-top">
                <summary>Downtime history · latest 20</summary>
                {e.downtime.map((d) => (
                  <p key={d.id}>
                    {formatDate(d.startedAt)} → {d.endedAt ? formatDate(d.endedAt) : "Ongoing"}
                    <br />
                    {d.reason}
                    {d.resolution ? ` · ${d.resolution}` : ""}
                  </p>
                ))}
              </details>
            </section>
          );
        })}
      </div>
    </>
  );
}
