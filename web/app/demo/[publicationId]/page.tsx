export default async function Page({
  params,
}: {
  params: Promise<{ publicationId: string }>;
}) {
  const { publicationId } = await params;
  return (
    <main className="customer-demo">
      <p className="eyebrow">FORGE demo</p>
      <h1>Restaurant concierge</h1>
      <p>
        Try asking about opening hours, the menu, or how to reach the
        restaurant.
      </p>
      <iframe
        src={`/embed/${encodeURIComponent(publicationId)}`}
        title="Restaurant customer chat"
      />
    </main>
  );
}
