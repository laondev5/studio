import { AdsWorkspace } from "./AdsWorkspace";

type Props = { params: Promise<{ slug: string }> };

export default async function AdsPage({ params }: Props) {
  const { slug } = await params;
  return <AdsWorkspace key={slug} slug={slug} />;
}
