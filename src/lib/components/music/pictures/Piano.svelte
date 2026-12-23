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
    <path d="M25 27C25 21.5 29.5 18 35.5 18H60.5C66.5 18 71 21.5 71 27V29H25V27Z" />
    <rect x="33" y="54" width="4" height="16" />
    <rect x="46" y="54" width="4" height="16" />
    <rect x="59" y="54" width="4" height="16" />
  </g>
  <g fill="currentColor">
    <path
      fill-rule="evenodd"
      d="M25 26H71C75.4 26 79 29.6 79 34V67C79 71.4 75.4 75 71 75H25C20.6 75 17 71.4 17 67V34C17 29.6 20.6 26 25 26ZM24.5 35C23.1 35 22 36.1 22 37.5V66.5C22 67.9 23.1 69 24.5 69H71.5C72.9 69 74 67.9 74 66.5V37.5C74 36.1 72.9 35 71.5 35H24.5Z"
    />
    <rect x="31.2" y="34" width="7.6" height="21.5" rx="2.5" />
    <rect x="44.2" y="34" width="7.6" height="21.5" rx="2.5" />
    <rect x="57.2" y="34" width="7.6" height="21.5" rx="2.5" />
  </g>
</svg>
