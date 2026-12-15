export default function LoadingCollections() {
  return (
    <section aria-busy="true" aria-label="Loading collections" className="collection-cards">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="collection-card collection-skeleton" />
      ))}
    </section>
  );
}
