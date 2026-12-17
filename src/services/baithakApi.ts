import {
  BaithakBackendConfig,
  BaithakRepairApi,
  BaithakSolverApi,
  BaithakVersionApi,
} from './baithakContracts';
import {
  HttpSeatingRepairAdapter,
  HttpSeatingSolverAdapter,
  HttpVersionHistoryAdapter,
} from './httpBaithakAdapters';
import {
  LocalSeatingRepairAdapter,
  LocalSeatingSolverAdapter,
  LocalVersionHistoryAdapter,
} from './localBaithakAdapters';

export * from './baithakContracts';
export * from './localBaithakAdapters';
export * from './httpBaithakAdapters';

export interface BaithakServices {
  solverApi: BaithakSolverApi;
  repairApi: BaithakRepairApi;
  versionApi: BaithakVersionApi;
  backendConfigured: boolean;
  backendBaseUrl?: string;
}

/**
 * Selects Production HTTP adapters when VITE_BAITHAK_API_BASE_URL (or config.baseUrl)
 * is provided, otherwise uses clearly labeled Local Workspace adapters.
 */
export function createBaithakServices(config?: BaithakBackendConfig): BaithakServices {
  const envBaseUrl =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_BAITHAK_API_BASE_URL
      ? String(import.meta.env.VITE_BAITHAK_API_BASE_URL).trim()
      : '';
  const baseUrl = (config?.baseUrl ?? envBaseUrl).trim();
  const backendConfigured = Boolean(baseUrl);

  if (backendConfigured) {
    const httpConfig = { ...config, baseUrl };
    return {
      solverApi: new HttpSeatingSolverAdapter(httpConfig),
      repairApi: new HttpSeatingRepairAdapter(httpConfig),
      versionApi: new HttpVersionHistoryAdapter(httpConfig),
      backendConfigured: true,
      backendBaseUrl: baseUrl,
    };
  }

  return {
    solverApi: new LocalSeatingSolverAdapter(),
    repairApi: new LocalSeatingRepairAdapter(),
    versionApi: new LocalVersionHistoryAdapter(),
    backendConfigured: false,
  };
}
