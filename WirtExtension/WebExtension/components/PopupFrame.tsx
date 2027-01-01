import React from "react";

import styles from "./PopupFrame.module.css";

export interface PopupFrameProps {
	readonly srcDoc?: string;
	readonly src?: string;
	readonly title: string;
	readonly height?: number | null;
	readonly iframeRef?: React.RefObject<HTMLIFrameElement | null>;
}

export const PopupFrame: React.FC<PopupFrameProps> = ({
	srcDoc,
	src,
	title,
	height,
	iframeRef,
}) => {
	return (
		<div
			className={styles.frameContainer}
			style={height ? { height: `${height}px` } : undefined}
		>
			<iframe
				ref={iframeRef}
				className={styles.popupFrame}
				srcDoc={srcDoc}
				src={src}
				sandbox="allow-scripts allow-forms allow-same-origin allow-modals"
				title={title}
			/>
		</div>
	);
};
