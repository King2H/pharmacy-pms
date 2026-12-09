import { API_BASE_PATH } from '@pms/shared';

/** The largest request body the API reads. */
export const BODY_LIMIT = '1mb';
/** An import's rows (#42): 20,000 products fit in it. */
export const IMPORT_BODY_LIMIT = '16mb';
/** Where the import routes are, which read their own, larger bodies. */
export const IMPORTS_PATH = `${API_BASE_PATH}/imports/`;
