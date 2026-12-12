export const feedbackDialog = $state<{ opener: Element | null; bug: boolean }>({
  opener: null,
  bug: false,
});

export function openFeedback(event: MouseEvent, bug = false) {
  if (!(event.currentTarget instanceof Element)) return;
  feedbackDialog.bug = bug;
  feedbackDialog.opener = event.currentTarget;
}
