import { BoardCanvas } from "./BoardCanvas";

type Props = { params: Promise<{ slug: string; id: string }> };

export default async function BoardPage({ params }: Props) {
  const { slug, id } = await params;
  return <BoardCanvas slug={slug} id={id} />;
}
