<script lang="ts">
  // A drawing of the set of profile pictures: ProfilePicture.svelte draws it, and decides
  // everything else about it.
</script>

<svg
  class="profile-drawing"
  xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 96 96"
  aria-hidden="true"
>
  <g fill="currentColor" fill-opacity="0.45">
    <rect x="70.5" y="34" width="4" height="12" rx="2" />
    <circle cx="72.5" cy="46.5" r="4" />
    <path d="M69 50H76L79 65C79.4 67 77.8 68.5 75.8 68.5H69.2C67.2 68.5 65.6 67 66 65L69 50Z" />
    <g transform="rotate(-36 48 48)">
      <rect x="59" y="38.5" width="4.5" height="19" rx="2" />
      <rect x="19" y="38.5" width="4.5" height="19" rx="2" />
    </g>
  </g>
  <g fill="currentColor" transform="rotate(-36 48 48)">
    <path
      fill-rule="evenodd"
      d="M16 40.5H80C82.8 40.5 85 42.7 85 45.5V50.5C85 53.3 82.8 55.5 80 55.5H16C13.2 55.5 11 53.3 11 50.5V45.5C11 42.7 13.2 40.5 16 40.5ZM72 45A3.6 3 0 1 0 72 51A3.6 3 0 1 0 72 45ZM50 44.7A3.3 3.3 0 1 0 50 51.3A3.3 3.3 0 1 0 50 44.7ZM38 44.7A3.3 3.3 0 1 0 38 51.3A3.3 3.3 0 1 0 38 44.7ZM26 44.7A3.3 3.3 0 1 0 26 51.3A3.3 3.3 0 1 0 26 44.7Z"
    />
  </g>
</svg>
