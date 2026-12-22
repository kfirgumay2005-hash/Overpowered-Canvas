import type { AnyModule } from "../core/module";
import { autoEdgesModule } from "./auto-edges";
import { canvasMetadataModule } from "./canvas-metadata";
import { canvasPropertiesModule } from "./canvas-properties";
import { canvasSearchModule } from "./canvas-search";
import { canvasCommandsModule } from "./canvas-commands";
import { collapsibleGroupsModule } from "./collapsible-groups";
import { encapsulateModule } from "./encapsulate";
import { eventsApiModule } from "./events-api";
import { focusModeModule } from "./focus-mode";
import { pdfAnnotationModule } from "./pdf-annotation";
import { portalsModule } from "./portals";
import { presentationModule } from "./presentation";
import { styleAttributesModule } from "./style-attributes";
import { imageExportModule } from "./image-export";
import { nodeLinksModule } from "./node-links";
import { readonlyPlusModule } from "./readonly-plus";
import { autoLayoutModule } from "./auto-layout";
import { autoResizeModule } from "./auto-resize";
import { branchCollapseModule } from "./branch-collapse";
import { mindmapModule } from "./mindmap";
import { betterDefaultsModule } from "./better-defaults";
import { directionModule } from "./direction";
import { performanceModule } from "./performance";
import { createGroupModule } from "./create-group";
import { customColorsModule } from "./custom-colors";
import { diagnosticsModule } from "./diagnostics";
import { drawingModule } from "./drawing";
import { freeLinesModule } from "./free-lines";
import { shapesModule } from "./shapes";
import { stickyNotesModule } from "./sticky-notes";
import { floatingTextModule } from "./floating-text";
import { infiniteLinesModule } from "./infinite-lines";
import { imageCropModule } from "./image-crop";
import { edgeEditingModule } from "./edge-editing";
import { lockItemsModule } from "./lock-items";
import { minimapModule } from "./minimap";
import { gridModule } from "./grid";
import { framesModule } from "./frames";
import { boardTemplatesModule } from "./board-templates";
import { canvasMarkdownModule } from "./canvas-markdown";
import { noteBlocksModule } from "./note-blocks";
import { lassoModule } from "./lasso";
import { textHighlightModule } from "./text-highlight";
import { clipboardModule } from "./clipboard";
import { kanbanModule } from "./kanban";
import { queryGroupsModule } from "./query-groups";
import { edgeRoutingModule } from "./edge-routing";
import { edgeStylesModule } from "./edge-styles";
import { edgeToolsModule } from "./edge-tools";
import { floatingEdgesModule } from "./floating-edges";
import { nodeBordersModule } from "./node-borders";
import { nodeShapesModule } from "./node-shapes";
import { nodeTemplatesModule } from "./node-templates";
import { textAlignModule } from "./text-align";
import { toolbarSizeModule } from "./toolbar-size";
import { barButtonsModule } from "./bar-buttons";
import { variableBreakpointsModule } from "./variable-breakpoints";
import { layersModule } from "./layers";
import { pagesModule } from "./pages";
import { textPagesModule } from "./text-pages";
import { paperModule } from "./paper";
import { autoLinkModule } from "./auto-link";
import { viewMemoryModule } from "./view-memory";
import { smartGroupsModule } from "./smart-groups";
import { paragraphIndentModule } from "./paragraph-indent";
import { noteFontSizeModule } from "./note-font-size";
import { emojiPickerModule } from "./emoji-picker";
import { menuStyleModule } from "./menu-style";
import { flowchartReviewModule } from "./flowchart-review";
import { cardToolsModule } from "./card-tools";
import { commentsModule } from "./comments";
import { effectsModule } from "./effects";
import { linkPreviewsModule } from "./link-previews";
import { boardBackgroundModule } from "./board-background";
import { linkBoardModule } from "./link-board";
import { notePicksModule } from "./note-picks";
import { mermaidModule } from "./mermaid";
import { boardFilterModule } from "./board-filter";
import { savedViewsModule } from "./saved-views";
import { pinnedCardsModule } from "./pinned-cards";
import { stickersModule } from "./stickers";
import { removedCardsModule } from "./removed-cards";
import { iconLibrariesModule } from "./icon-libraries";
import { circuitsModule } from "./circuits";
import { noteViewsModule } from "./note-views";

/** Every feature module, in display order within its settings group. */
export const MODULES: readonly AnyModule[] = [
	betterDefaultsModule,
	directionModule,
	boardBackgroundModule,
	performanceModule,
	nodeShapesModule,
	nodeBordersModule,
	textAlignModule,
	autoResizeModule,
	customColorsModule,
	emojiPickerModule,
	layersModule,
	nodeTemplatesModule,
	cardToolsModule,
	commentsModule,
	effectsModule,
	linkPreviewsModule,
	createGroupModule,
	variableBreakpointsModule,
	edgeStylesModule,
	edgeRoutingModule,
	floatingEdgesModule,
	edgeToolsModule,
	canvasMetadataModule,
	canvasPropertiesModule,
	autoEdgesModule,
	linkBoardModule,
	notePicksModule,
	autoLinkModule,
	nodeLinksModule,
	noteViewsModule,
	canvasSearchModule,
	readonlyPlusModule,
	imageExportModule,
	mermaidModule,
	canvasCommandsModule,
	clipboardModule,
	toolbarSizeModule,
	menuStyleModule,
	barButtonsModule,
	presentationModule,
	portalsModule,
	collapsibleGroupsModule,
	focusModeModule,
	encapsulateModule,
	pdfAnnotationModule,
	styleAttributesModule,
	eventsApiModule,
	mindmapModule,
	branchCollapseModule,
	autoLayoutModule,
	pagesModule,
	textPagesModule,
	paperModule,
	viewMemoryModule,
	boardFilterModule,
	savedViewsModule,
	pinnedCardsModule,
	drawingModule,
	lassoModule,
	textHighlightModule,
	freeLinesModule,
	shapesModule,
	stickyNotesModule,
	stickersModule,
	iconLibrariesModule,
	circuitsModule,
	floatingTextModule,
	infiniteLinesModule,
	imageCropModule,
	edgeEditingModule,
	lockItemsModule,
	smartGroupsModule,
	minimapModule,
	gridModule,
	framesModule,
	boardTemplatesModule,
	canvasMarkdownModule,
	paragraphIndentModule,
	noteFontSizeModule,
	noteBlocksModule,
	kanbanModule,
	queryGroupsModule,
	flowchartReviewModule,
	removedCardsModule,
	diagnosticsModule,
];
