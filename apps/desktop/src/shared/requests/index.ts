import type { ContentRequest, ContentWindowRequest } from "./content";
import type { CoreRequest, CoreWindowRequest } from "./core";
import type { GroupRequest, GroupWindowRequest } from "./groups";
import type { FindRequest, FindWindowRequest } from "./find";
import type { LinksRequest, LinksWindowRequest } from "./links";
import type { GithubRequest } from "./github";
import type { ReviewRequest } from "./review";
import type { UiRequest, UiWindowRequest } from "./ui";
import type { ImagesRequest, ImagesWindowRequest } from "./images";
import type { EditRequest, EditWindowRequest } from "./edit";

/** CLI -> main, one JSON object per line over the local socket.
 *  `project` accepts an id, a name or a path inside the project. */
export type CliRequest = CoreRequest | GroupRequest | ContentRequest | LinksRequest | FindRequest | EditRequest | ImagesRequest | GithubRequest | ReviewRequest | UiRequest;

/** Main -> window, for what only the window knows or can do. It answers with
 *  the data, or an error that is passed on to the command line as it is. */
export type WindowRequest = CoreWindowRequest | GroupWindowRequest | ContentWindowRequest | FindWindowRequest | LinksWindowRequest | EditWindowRequest | ImagesWindowRequest | UiWindowRequest;
