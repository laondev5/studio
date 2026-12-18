import { Dashboard } from "./Dashboard";

type Props = { params: Promise<{ slug: string }> };

export default async function BrandPage({ params }: Props) {
  const { slug } = await params;
  return <Dashboard slug={slug} />;
}
