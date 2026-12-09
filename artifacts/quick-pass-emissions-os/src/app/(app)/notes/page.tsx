import { currentUser } from "@/lib/access";
import { personalWorkspace } from "@/modules/personal/service";
import { PersonalWorkspace } from "@/components/personal-workspace";
export default async function NotesPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const user = await currentUser();
  return (
    <PersonalWorkspace
      initialData={await personalWorkspace(user.id)}
      openSummaries={(await searchParams).view === "summaries"}
    />
  );
}
