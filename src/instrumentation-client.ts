// Runs before the app hydrates, so the guards are in place for the first render.
import { installTranslationDomGuard } from '@/lib/translation-dom-guard';
import { installPageLeaveTracking } from '@/lib/utils/chunk-load-error';

installTranslationDomGuard();
installPageLeaveTracking();
