<script lang="ts">
  import MusicPageError from '$cmp/music/MusicPageError.svelte';

  // A page under /library that could not be loaded, as with no connection: its own error page, which
  // says so with the way back (MusicPageError). The App's own pages keep src/routes/+error.svelte.
</script>

<MusicPageError />
