import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function EntryPlaceholder({ title }: { title: string }) {
	return (
		<span className="whitespace-normal">
			Write in Place:{" "}
			<ReactMarkdown
				remarkPlugins={[remarkGfm]}
				allowedElements={["br", "img"]}
				unwrapDisallowed
				skipHtml
				components={{
					br: () => <> </>,
					img: ({ alt }) => <>{alt}</>,
				}}
			>
				{title}
			</ReactMarkdown>
		</span>
	);
}
