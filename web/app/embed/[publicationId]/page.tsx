import { CustomerChat } from "@/components/public-chat/customer-chat";

export default async function Page({
  params,
}: {
  params: Promise<{ publicationId: string }>;
}) {
  const { publicationId } = await params;
  return <CustomerChat publicationId={publicationId} />;
}
