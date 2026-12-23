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
    <path
      d="M16.5 34C18 32.8 20.1 33.2 21 34.9C19 39.2 18.6 44.5 20.2 49.4C20.8 51.2 19.6 53.1 17.8 53.4C16.2 53.7 14.7 52.7 14.2 51.1C12.2 44.9 12.8 38.2 15.6 34.8C15.8 34.5 16.1 34.2 16.5 34Z"
    />
    <path
      d="M77.8 28.5C79.4 28.1 81 29.1 81.5 30.7C83.5 36.9 83 43.7 80.2 47.4C79.1 48.9 76.9 49.1 75.6 47.8C74.5 46.7 74.4 45 75.2 43.7C77.2 40.3 77.5 35.6 76 31.3C75.5 29.8 76.4 28.8 77.8 28.5Z"
    />
    <g transform="rotate(-10 48 48)">
      <ellipse cx="48" cy="67" rx="22" ry="5.5" />
    </g>
  </g>
  <g fill="currentColor" transform="rotate(-10 48 48)">
    <circle cx="48" cy="19" r="6" />
    <circle cx="48" cy="74.5" r="7" />
    <path
      fill-rule="evenodd"
      d="M48 23.5C36.5 23.5 29.5 32 28.5 44C27.8 52 25.5 58 20.5 62.5C18.8 64 19.6 67 22 67.5C30 69 66 69 74 67.5C76.4 67 77.2 64 75.5 62.5C70.5 58 68.2 52 67.5 44C66.5 32 59.5 23.5 48 23.5ZM31.5 54.5C41 57.5 55 57.5 64.5 54.5C65.7 54.1 67 54.9 67.2 56.2C67.4 57.4 66.6 58.6 65.4 59C54.8 62.3 41.2 62.3 30.6 59C29.4 58.6 28.6 57.4 28.8 56.2C29 54.9 30.3 54.1 31.5 54.5Z"
    />
  </g>
</svg>
