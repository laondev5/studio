import { CampaignCanvas } from "./CampaignCanvas";

type Props = { params: Promise<{ slug: string; id: string }> };

export default async function CampaignPage({ params }: Props) {
  const { slug, id } = await params;
  return <CampaignCanvas key={`${slug}:${id}`} slug={slug} id={id} />;
}
