// Runs before every Jest suite (see jest.config.cjs).
// Keep this fallback for Node/jsdom combinations without TextEncoder/TextDecoder, used by react-router v7.
import { TextDecoder, TextEncoder } from "util";

global.TextEncoder = global.TextEncoder || TextEncoder;
global.TextDecoder = global.TextDecoder || TextDecoder;

// The data cache is global to a page: every test starts without what a previous one cached.
import { clear as clearCache } from "@/lib/swr";

beforeEach(() => { clearCache(); });
