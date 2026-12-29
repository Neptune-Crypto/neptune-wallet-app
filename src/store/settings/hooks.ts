import { useAppSelector } from "@/store/hooks";

export const useLoadingSttrings = () => {
  return useAppSelector((state) => state.settings.loadingSettings);
};
export const useSettingActionData = () => {
  return useAppSelector((state) => state.settings.acctionData);
};

export const useCurrentPlatform = () => {
  return useAppSelector((state) => state.settings.platform);
};

export const useCacheFiles = () => {
  return useAppSelector((state) => state.settings.cacheFiles);
};

export const useAutoLockMinutes = () => {
  return useAppSelector((state) => state.settings.autoLockMinutes);
};

export const useDiskCache = () => {
  return useAppSelector((state) => state.settings.diskCache);
};

export const useSendPassword = () => {
  return useAppSelector((state) => state.settings.sendPassword);
};

export const useDataDir = () => {
  return useAppSelector((state) => state.settings.dataDir);
};

export const useFiatCurrency = () => {
  return useAppSelector((state) => state.settings.fiatCurrency);
};

export const useFiatChoices = () => {
  return useAppSelector((state) => state.settings.fiatChoices);
};

export const useNptPrice = () => {
  return useAppSelector((state) => state.settings.nptPrice);
};

export const useLinkHandler = () => {
  return useAppSelector((state) => state.settings.linkHandler);
};
