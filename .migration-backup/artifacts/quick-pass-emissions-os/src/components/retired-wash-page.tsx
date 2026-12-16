import Link from "next/link";
import { PageHeader } from "@/components/shared";
import { RETIRED_WASH_MESSAGE } from "@/lib/product-scope";

export function RetiredWashPage() {
  return (
    <>
      <PageHeader title="This feature has been retired" />
      <section className="card card-body">
        <p>{RETIRED_WASH_MESSAGE}</p>
        <Link className="button button-primary" href="/dashboard">
          Open Manager Dashboard
        </Link>
      </section>
    </>
  );
}
