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
  <g fill="currentColor" fill-opacity="0.45" transform="rotate(35 48 52)">
    <path d="M40.8 52H55.2L49.5 69.8C49 71.2 47 71.2 46.5 69.8L40.8 52Z" />
  </g>
  <g fill="currentColor">
    <rect x="40" y="11" width="16" height="7.5" rx="3.7" />
    <rect x="44" y="17" width="8" height="7" />
    <path
      fill-rule="evenodd"
      d="M48 22A30 30 0 1 0 48 82A30 30 0 1 0 48 22ZM48 29A23 23 0 1 0 48 75A23 23 0 1 0 48 29Z"
    />
    <g transform="rotate(35 48 52)">
      <path fill-rule="evenodd" d="M46.5 34.2C47 32.8 49 32.8 49.5 34.2L55.2 52H40.8L46.5 34.2Z" />
      <circle cx="48" cy="52" r="4.5" />
    </g>
  </g>
</svg>
