import { parseSplitViewPagesFromWorkspacePathname } from '@/app/routing/split-view/utils/parseSplitViewPagesFromWorkspacePathname';
import { verifyEmailRedirectPathState } from '@/auth/states/verifyEmailRedirectPathState';
import { ONBOARDING_PATHS } from '@/auth/constants/OnboardingPaths';
import { ONGOING_USER_CREATION_PATHS } from '@/auth/constants/OngoingUserCreationPaths';
import { useIsLogged } from '@/auth/hooks/useIsLogged';
import { currentWorkspaceState } from '@/auth/states/currentWorkspaceState';
import { returnToPathState } from '@/auth/states/returnToPathState';
import { billingState } from '@/client-config/states/billingState';
import { useIsCurrentLocationOnAWorkspace } from '@/domain-manager/hooks/useIsCurrentLocationOnAWorkspace';
import { useShouldOpenGettingStarted } from '@/getting-started/hooks/useShouldOpenGettingStarted';
import { isMinimalMetadataReadyState } from '@/metadata-store/states/isMinimalMetadataReadyState';
import { useDefaultHomePagePath } from '@/navigation/hooks/useDefaultHomePagePath';
import { objectMetadataItemsSelector } from '@/object-metadata/states/objectMetadataItemsSelector';
import { type EnrichedObjectMetadataItem } from '@/object-metadata/types/EnrichedObjectMetadataItem';
import { useOnboardingStatus } from '@/onboarding/hooks/useOnboardingStatus';
import { isOnboardingCheckoutPendingState } from '@/onboarding/states/isOnboardingCheckoutPendingState';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import { useIsWorkspaceActivationStatusEqualsTo } from '@/workspace/hooks/useIsWorkspaceActivationStatusEqualsTo';
import { getTrustedExternalReturnUrl } from '@/auth/sign-in-up/utils/getTrustedExternalReturnUrl';
import { isValidReturnToPath } from '@/auth/utils/isValidReturnToPath';
import { useQuery } from '@apollo/client/react';
import { isNonEmptyString } from '@sniptt/guards';
import { matchPath, useLocation, useMatches } from 'react-router-dom';
import { AppPath, SettingsPath } from 'twenty-shared/types';
import { getSettingsPath, isDefined } from 'twenty-shared/utils';
import { WorkspaceActivationStatus } from 'twenty-shared/workspace';
import {
  FindOnePageLayoutTypeDocument,
  OnboardingStatus,
  PageLayoutType,
} from '~/generated-metadata/graphql';
import { isMatchingLocation } from '~/utils/isMatchingLocation';

const readReturnToPathFromUrlSearchParams = (): string | null => {
  const value = new URLSearchParams(window.location.search).get('returnToPath');

  return value && isValidReturnToPath(value) ? value : null;
};

// OMNIA-CUSTOM: a saved path to a deactivated or deleted object's index (e.g. a
// stale /objects/companies from before sign-in) must not become the landing page
const isRecordIndexPathOfUnavailableObject = (
  path: string,
  objectMetadataItems: Pick<
    EnrichedObjectMetadataItem,
    'namePlural' | 'isActive'
  >[],
) => {
  const objectNamePlural = matchPath(
    AppPath.RecordIndexPage,
    path.split(/[?#]/)[0],
  )?.params.objectNamePlural;

  return (
    isNonEmptyString(objectNamePlural) &&
    !objectMetadataItems.some(
      (objectMetadataItem) =>
        objectMetadataItem.namePlural === objectNamePlural &&
        objectMetadataItem.isActive,
    )
  );
};

export const usePageChangeEffectNavigateLocation = () => {
  const isLogged = useIsLogged();
  const currentWorkspace = useAtomStateValue(currentWorkspaceState);
  const { isOnAWorkspace } = useIsCurrentLocationOnAWorkspace();
  const onboardingStatus = useOnboardingStatus();
  const isWorkspaceSuspended = useIsWorkspaceActivationStatusEqualsTo(
    WorkspaceActivationStatus.SUSPENDED,
  );
  const { defaultHomePagePath } = useDefaultHomePagePath();
  const location = useLocation();
  const { shouldOpenGettingStarted, isLoading: isGettingStartedLoading } =
    useShouldOpenGettingStarted({
      isEnabled:
        isLogged &&
        isOnAWorkspace &&
        onboardingStatus === OnboardingStatus.COMPLETED &&
        !isWorkspaceSuspended,
    });
  const billing = useAtomStateValue(billingState);
  const isBillingEnabled = billing?.isBillingEnabled ?? false;

  const someMatchingLocationOf = (appPaths: AppPath[]): boolean =>
    appPaths.some((appPath) => isMatchingLocation(location, appPath));

  const objectNamePlural = useMatches().at(-1)?.params.objectNamePlural ?? '';
  const isOnRecordIndexPage =
    parseSplitViewPagesFromWorkspacePathname(location.pathname)?.first.type ===
    'list';
  const objectMetadataItems = useAtomStateValue(objectMetadataItemsSelector);
  const objectMetadataItem = objectMetadataItems?.find(
    (objectMetadataItem) => objectMetadataItem.namePlural === objectNamePlural,
  );
  const isMinimalMetadataReady = useAtomStateValue(isMinimalMetadataReadyState);

  const pageLayoutId = matchPath(AppPath.PageLayoutPage, location.pathname)
    ?.params.pageLayoutId;
  const isOnPageLayoutPage = isMatchingLocation(
    location,
    AppPath.PageLayoutPage,
  );

  const { data: pageLayoutData, loading: isPageLayoutLoading } = useQuery(
    FindOnePageLayoutTypeDocument,
    {
      variables: { id: pageLayoutId ?? '' },
      skip: !isOnPageLayoutPage || !isDefined(pageLayoutId),
    },
  );
  const verifyEmailRedirectPath = useAtomStateValue(
    verifyEmailRedirectPathState,
  );

  const returnToPath = useAtomStateValue(returnToPathState);
  const requestedReturnToPath = isNonEmptyString(returnToPath)
    ? returnToPath
    : readReturnToPathFromUrlSearchParams();
  // OMNIA-CUSTOM: judged once metadata is ready; before that, the index guards
  // below catch an unavailable object after the navigation
  const resolvedReturnToPath =
    isMinimalMetadataReady &&
    isNonEmptyString(requestedReturnToPath) &&
    isRecordIndexPathOfUnavailableObject(
      requestedReturnToPath,
      objectMetadataItems,
    )
      ? null
      : requestedReturnToPath;
  const homePath = shouldOpenGettingStarted
    ? AppPath.GettingStarted
    : defaultHomePagePath;
  const landingPath =
    resolvedReturnToPath ?? (isGettingStartedLoading ? undefined : homePath);

  const isOnboardingCheckoutPending = useAtomStateValue(
    isOnboardingCheckoutPendingState,
  );

  if (
    (!isLogged || !isOnAWorkspace || !isDefined(currentWorkspace)) &&
    !someMatchingLocationOf([
      ...ONGOING_USER_CREATION_PATHS,
      AppPath.ResetPassword,
    ])
  ) {
    return AppPath.SignInUp;
  }

  if (
    onboardingStatus === OnboardingStatus.PLAN_REQUIRED &&
    !someMatchingLocationOf([
      AppPath.PlanRequired,
      AppPath.PlanRequiredSuccess,
      AppPath.BookCall,
    ])
  ) {
    if (
      isMatchingLocation(location, AppPath.VerifyEmail) &&
      isDefined(verifyEmailRedirectPath)
    ) {
      return verifyEmailRedirectPath;
    }
    return AppPath.PlanRequired;
  }

  if (isWorkspaceSuspended) {
    const isOnSuspendedWorkspaceAllowedPage = [
      SettingsPath.Billing,
      SettingsPath.BillingPlans,
      SettingsPath.ProfilePage,
    ].some((settingsPath) =>
      isMatchingLocation(location, getSettingsPath(settingsPath)),
    );

    if (!isOnSuspendedWorkspaceAllowedPage) {
      return getSettingsPath(SettingsPath.Billing);
    }

    return;
  }

  if (
    onboardingStatus === OnboardingStatus.WORKSPACE_ACTIVATION &&
    !isMatchingLocation(location, AppPath.WorkspaceActivation)
  ) {
    return AppPath.WorkspaceActivation;
  }

  if (
    onboardingStatus === OnboardingStatus.PROFILE_CREATION &&
    !isMatchingLocation(location, AppPath.CreateProfile)
  ) {
    return AppPath.CreateProfile;
  }

  if (
    onboardingStatus === OnboardingStatus.SYNC_EMAIL &&
    !isMatchingLocation(location, AppPath.SyncEmails)
  ) {
    return AppPath.SyncEmails;
  }

  if (
    onboardingStatus === OnboardingStatus.INVITE_TEAM &&
    !isMatchingLocation(location, AppPath.InviteTeam)
  ) {
    return AppPath.InviteTeam;
  }

  if (isBillingEnabled && onboardingStatus === OnboardingStatus.COMPLETED) {
    if (isMatchingLocation(location, AppPath.InviteTeam)) {
      return AppPath.PlanRequired;
    }
    if (isMatchingLocation(location, AppPath.PlanRequired)) {
      return;
    }
  }

  if (
    onboardingStatus === OnboardingStatus.COMPLETED &&
    someMatchingLocationOf([
      ...ONBOARDING_PATHS,
      ...ONGOING_USER_CREATION_PATHS,
    ]) &&
    !isMatchingLocation(location, AppPath.ResetPassword) &&
    isLogged &&
    isOnAWorkspace
  ) {
    if (
      isMatchingLocation(location, AppPath.PlanRequiredSuccess) &&
      isOnboardingCheckoutPending
    ) {
      return;
    }

    // OMNIA-CUSTOM: stay while useRedirectToTrustedExternalReturnUrl sends the user to the
    // trusted sibling URL in the query; it navigates to / itself if that fails
    if (
      someMatchingLocationOf([AppPath.SignInUp, AppPath.Verify]) &&
      isDefined(getTrustedExternalReturnUrl())
    ) {
      return;
    }

    return landingPath;
  }

  if (isMatchingLocation(location, AppPath.Index) && isLogged) {
    return landingPath;
  }

  if (isMatchingLocation(location, AppPath.Dpa)) {
    return getSettingsPath(SettingsPath.LegalDpa);
  }

  if (
    isMinimalMetadataReady &&
    isOnRecordIndexPage &&
    isNonEmptyString(objectNamePlural) &&
    !isDefined(objectMetadataItem)
  ) {
    return AppPath.NotFound;
  }

  // OMNIA-CUSTOM: a deactivated object's index (e.g. Companies from a stale link
  // or browser history) sends the user home instead of an unusable page
  if (
    isMinimalMetadataReady &&
    isMatchingLocation(location, AppPath.RecordIndexPage) &&
    isDefined(objectMetadataItem) &&
    !objectMetadataItem.isActive
  ) {
    return defaultHomePagePath;
  }

  if (
    isOnPageLayoutPage &&
    isDefined(pageLayoutId) &&
    !isPageLayoutLoading &&
    (!isDefined(pageLayoutData?.getPageLayout) ||
      pageLayoutData.getPageLayout.type !== PageLayoutType.STANDALONE_PAGE)
  ) {
    return AppPath.NotFound;
  }

  return;
};
