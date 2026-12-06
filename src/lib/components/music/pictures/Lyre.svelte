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
    <rect x="37" y="25" width="4" height="36" rx="1" />
    <rect x="46" y="25" width="4" height="36" rx="1" />
    <rect x="55" y="25" width="4" height="36" rx="1" />
  </g>
  <g fill="currentColor">
    <rect x="21" y="20" width="54" height="7" rx="3.5" />
    <path
      fill-rule="evenodd"
      d="M29 15.5C25 15.5 22 18.5 23 23C19 31 17 41 20 51C21.5 56 22 61 23 66C25 76 35 82 48 82C61 82 71 76 73 66C74 61 74.5 56 76 51C79 41 77 31 73 23C74 18.5 71 15.5 67 15.5C64.5 15.5 63 17.5 63 20V27C66 34 67 43 64 51C62 56 56 59 48 59C40 59 34 56 32 51C29 43 30 34 33 27V20C33 17.5 31.5 15.5 29 15.5ZM48 66A4.2 4.2 0 1 0 48 74.4A4.2 4.2 0 1 0 48 66Z"
    />
  </g>
</svg>
