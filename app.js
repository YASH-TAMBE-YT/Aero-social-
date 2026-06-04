/**
 * AeroSocial Client-Side Application Logic
 * 
 * This file handles:
 * 1. Authentication State (Token storage & verification)
 * 2. API Communication with the FastAPI backend
 * 3. Dynamic Section Switching (Feed, Profile, DMs)
 * 4. Post Creation, Likes toggling, Follow actions, and Comments rendering
 * 5. DM Messaging Simulator (via localStorage with simulated bot replies)
 * 6. Responsive Menu controls (Hamburger drawers)
 */

// --- CONFIGURATION & GLOBAL STATE ---
// Dynamically resolve API URL: uses window.location.origin if running on port 8000 or tunneled/production domain.
// Falls back to http://localhost:8000 if opened locally via file:// or Live Server (e.g. port 5500).
const API_BASE_URL = window.location.origin.includes('localhost:8000') || (!window.location.origin.includes('localhost') && !window.location.origin.includes('127.0.0.1'))
    ? window.location.origin
    : 'http://localhost:8000';
let currentUser = null;                       // Holds authenticated user profile details
let activeTab = 'feed-section';               // Current active section
let activeChatContact = null;                 // Active contact object in the DM view
let allPosts = [];                            // Cache of all loaded posts
let followStates = {};                        // Tracks who the user is following (userId -> boolean)
let currentFeedSource = 'following';          // Current feed source: 'following' or 'explore'
let chatPollInterval = null;                  // Interval ID for polling chat messages
let globalPollInterval = null;                // Interval ID for polling global unread messages
let unreadMessagesCount = parseInt(localStorage.getItem('unreadMessagesCount') || '0'); // Persisted unread messages count

// --- BOOTSTRAP / INITIALIZATION ---
document.addEventListener('DOMContentLoaded', () => {
    initApp();
    setupEventListeners();
});

/**
 * Checks if the user is already authenticated on app launch.
 * If yes, retrieves their profile and loads the feed.
 * If no, exposes the Login/Signup authentication screen.
 */
async function initApp() {
    const token = localStorage.getItem('token');

    if (token) {
        // Attempt to fetch current user's profile to verify token freshness
        const success = await fetchUserProfile();
        if (success) {
            showToast(`Welcome back, ${currentUser.username}!`, 'success');
            switchToAppView();
            loadFeed();
            initDMs(); // Set up DM system mock data
            startGlobalPolling();
        } else {
            // Token is invalid/expired, clear storage and show auth
            localStorage.removeItem('token');
            switchToAuthView();
        }
    } else {
        switchToAuthView();
    }
}

// --- NETWORK WRAPPERS (AUTH & HEADERS) ---

/**
 * Standard fetch wrapper that inserts the Authorization JWT token header.
 * Automatically handles unauthorized (401) states by sending the user to login.
 */
async function apiFetch(endpoint, options = {}) {
    const token = localStorage.getItem('token');

    // Ensure headers object exists
    options.headers = options.headers || {};

    // Add Bearer Token if present
    if (token) {
        options.headers['Authorization'] = `Bearer ${token}`;
    }

    // Default Content-Type to JSON if sending a body
    if (options.body && !(options.body instanceof FormData)) {
        options.headers['Content-Type'] = 'application/json';
    }

    try {
        const response = await fetch(`${API_BASE_URL}${endpoint}`, options);

        // Handle token expiration/unauthorized accesses
        if (response.status === 401 && token) {
            localStorage.removeItem('token');
            currentUser = null;
            switchToAuthView();
            showToast('Session expired. Please log in again.', 'error');
            throw new Error('Unauthorized');
        }

        return response;
    } catch (err) {
        console.error(`API Fetch Error on ${endpoint}:`, err);
        throw err;
    }
}

// --- USER AUTHENTICATION HANDLERS ---

/**
 * Retrieves the current logged in user details from the backend.
 * Uses the GET /me endpoint.
 */
async function fetchUserProfile() {
    try {
        const res = await apiFetch('/me');
        if (res.ok) {
            currentUser = await res.json();

            // Populate follow states cache
            followStates = {};
            if (currentUser.following_ids) {
                currentUser.following_ids.forEach(id => {
                    followStates[id] = true;
                });
            }

            // Set profile DOM details
            const capUsername = currentUser.username.charAt(0).toUpperCase() + currentUser.username.slice(1);
            document.getElementById('nav-username').textContent = `@${currentUser.username}`;
            document.getElementById('nav-avatar').textContent = currentUser.username.substring(0, 2).toUpperCase();
            document.getElementById('create-post-avatar').textContent = currentUser.username.substring(0, 2).toUpperCase();

            if (document.getElementById('nav-fullname')) {
                document.getElementById('nav-fullname').textContent = capUsername;
            }

            // Update Profile View details
            document.getElementById('profile-name').textContent = capUsername;
            if (document.getElementById('profile-handle')) {
                document.getElementById('profile-handle').textContent = `@${currentUser.username}`;
            }
            document.getElementById('profile-email').textContent = currentUser.email;
            document.getElementById('profile-avatar').textContent = currentUser.username.substring(0, 2).toUpperCase();

            // Update profile counts instantly
            if (document.getElementById('profile-followers-count')) {
                document.getElementById('profile-followers-count').textContent = currentUser.followers_count || 0;
            }
            if (document.getElementById('profile-following-count')) {
                document.getElementById('profile-following-count').textContent = currentUser.following_count || 0;
            }

            if (currentUser.created_at) {
                const joinDate = new Date(currentUser.created_at);
                document.getElementById('profile-date').textContent = joinDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
            }
            return true;
        }
        return false;
    } catch (e) {
        return false;
    }
}

/**
 * Processes Signup form submission
 * Sends username, email, and password to POST /signup
 */
async function handleSignup(e) {
    e.preventDefault();
    const username = document.getElementById('signup-username').value.trim();
    const email = document.getElementById('signup-email').value.trim();
    const password = document.getElementById('signup-password').value;

    try {
        const res = await fetch(`${API_BASE_URL}/signup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, email, password })
        });

        const data = await res.json();

        if (res.ok) {
            showToast('Registration successful! Please log in.', 'success');
            // Toggle form views back to login
            document.getElementById('signup-form').classList.add('hidden');
            document.getElementById('login-form').classList.remove('group');
            document.getElementById('login-form').classList.remove('hidden');
            document.getElementById('auth-subtitle').textContent = 'Welcome back! Please enter your details.';
        } else {
            showToast(data.detail || 'Signup failed', 'error');
        }
    } catch (err) {
        showToast('Unable to connect to the backend server.', 'error');
    }
}

/**
 * Processes Login form submission
 * Sends email and password to POST /login, stores JWT token, retrieves profile.
 */
async function handleLogin(e) {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;

    try {
        const res = await fetch(`${API_BASE_URL}/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });

        const data = await res.json();

        if (res.ok && data.access_token) {
            localStorage.setItem('token', data.access_token);

            // Get user profile
            const profileSuccess = await fetchUserProfile();
            if (profileSuccess) {
                showToast('Successfully signed in!', 'success');
                switchToAppView();
                loadFeed();
                initDMs();
                startGlobalPolling();

                // Clear form inputs
                document.getElementById('login-form').reset();
            }
        } else {
            showToast(data.detail || 'Invalid email or password', 'error');
        }
    } catch (err) {
        showToast('Unable to connect to the backend server.', 'error');
    }
}

/**
 * Logs out the user by clearing credentials and refreshing view state.
 */
function handleLogout() {
    stopGlobalPolling();
    localStorage.removeItem('token');
    currentUser = null;
    switchToAuthView();
    showToast('Logged out successfully.', 'info');
}

// --- FEED & POST OPERATIONS ---

/**
 * Fetches feed posts from GET /feed or GET /posts based on current filter and renders them.
 */
async function loadFeed() {
    const feedContainer = document.getElementById('feed-posts');

    // Update feed toggle active class visually
    const followingBtn = document.getElementById('feed-tab-following');
    const exploreBtn = document.getElementById('feed-tab-explore');
    if (followingBtn && exploreBtn) {
        if (currentFeedSource === 'following') {
            followingBtn.classList.add('active');
            exploreBtn.classList.remove('active');
        } else {
            exploreBtn.classList.add('active');
            followingBtn.classList.remove('active');
        }
    }

    // Toggle layout elements between Home (following) and Feed (explore)
    const storiesBar = document.querySelector('.stories-bar');
    const createPostCard = document.querySelector('.create-post-card');
    const exploreHeader = document.getElementById('explore-header');

    if (currentFeedSource === 'following') {
        if (storiesBar) storiesBar.classList.remove('hidden');
        if (createPostCard) createPostCard.classList.remove('hidden');
        if (exploreHeader) exploreHeader.classList.add('hidden');
        if (feedContainer) feedContainer.classList.remove('explore-grid');
    } else {
        if (storiesBar) storiesBar.classList.add('hidden');
        if (createPostCard) createPostCard.classList.add('hidden');
        if (exploreHeader) exploreHeader.classList.remove('hidden');
        if (feedContainer) feedContainer.classList.add('explore-grid');
    }

    try {
        const endpoint = currentFeedSource === 'following' ? '/feed' : '/posts';
        const res = await apiFetch(endpoint);
        if (res.ok) {
            allPosts = await res.json();

            // Sort posts by created_at descending (newest first)
            allPosts.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

            renderPostsList(allPosts, feedContainer);
        } else {
            feedContainer.innerHTML = `<div class="feed-loading"><p class="text-error">Could not retrieve feed posts.</p></div>`;
        }
    } catch (e) {
        feedContainer.innerHTML = `<div class="feed-loading"><p class="text-error">Connection to API failed.</p></div>`;
    }
}

/**
 * Renders a list of posts into a target container element
 */
function renderPostsList(posts, container) {
    if (posts.length === 0) {
        if (activeTab === 'feed-section' && currentFeedSource === 'following') {
            container.innerHTML = `
                <div class="card text-center" style="padding: 40px; color: var(--color-text-muted);">
                    <i class="fa-regular fa-user" style="font-size: 36px; margin-bottom: 12px; color: var(--color-border);"></i>
                    <p style="margin-bottom: 16px;">You aren't following anyone yet or your friends haven't posted.</p>
                    <button class="btn btn-accent btn-sm" onclick="setFeedSource('explore')" style="margin: 0 auto;">
                        <span>Explore Posts</span> <i class="fa-solid fa-compass"></i>
                    </button>
                </div>
            `;
        } else {
            container.innerHTML = `
                <div class="card text-center" style="padding: 40px; color: var(--color-text-muted);">
                    <i class="fa-regular fa-folder-open" style="font-size: 36px; margin-bottom: 12px; color: var(--color-border);"></i>
                    <p>No posts available yet. Be the first to publish something!</p>
                </div>
            `;
        }
        return;
    }

    container.innerHTML = '';

    posts.forEach(post => {
        const isOwnPost = post.author.id === currentUser.id;
        const postCard = document.createElement('div');
        postCard.className = 'card post-item-card';
        postCard.id = `post-${post.id}`;

        // Setup Date display
        const postDate = new Date(post.created_at);
        const formattedDate = postDate.toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });

        // Determine follow button text/class
        const isFollowing = followStates[post.author.id] || false;
        const followBtnHtml = isOwnPost ? '' : `
            <button class="follow-btn ${isFollowing ? 'following' : ''}" onclick="toggleFollow(${post.author.id}, this)">
                ${isFollowing ? '<i class="fa-solid fa-user-check"></i> Following' : '<i class="fa-solid fa-user-plus"></i> Follow'}
            </button>
        `;

        // Direct Message button in post headers
        const messageBtnHtml = isOwnPost ? '' : `
            <button class="post-message-btn" onclick="startChatWithUser(${post.author.id}, '${escapeHTML(post.author.username)}')">
                <i class="fa-regular fa-comment-dots"></i> Message
            </button>
        `;

        // Check if current user is author to show delete button
        const deleteBtnHtml = isOwnPost ? `
            <button class="action-btn delete-post-btn" onclick="deletePost(${post.id})" title="Delete post">
                <i class="fa-regular fa-trash-can"></i>
            </button>
        ` : '';

        const isPro = post.author.id % 2 === 0;
        const proBadgeHtml = isPro ? '<span class="pro-badge">Pro</span>' : '';

        // Build internal HTML structure
        postCard.innerHTML = `
            <div class="post-header">
                <div class="post-author-row">
                    <div class="avatar">${post.author.username.substring(0, 2).toUpperCase()}</div>
                    <div class="post-meta-details">
                        <div style="display: flex; align-items: center; gap: 6px;">
                            <span class="post-author-name">@${post.author.username}</span>
                            ${proBadgeHtml}
                        </div>
                        <span class="post-time">${formattedDate}</span>
                    </div>
                </div>
                <div style="display: flex; gap: 8px; align-items: center;">
                    ${followBtnHtml}
                    ${messageBtnHtml}
                    ${deleteBtnHtml}
                </div>
            </div>
            
            <div class="post-body">${escapeHTML(post.content)}</div>
            
            <div class="post-actions-row">
                <button class="action-btn" onclick="toggleLike(${post.id}, this)">
                    <i class="fa-regular fa-heart"></i>
                    <span>Likes (<span class="like-count">${post.likes_count}</span>)</span>
                </button>
                <button class="action-btn" onclick="openComments(${post.id})">
                    <i class="fa-regular fa-comment"></i>
                    <span>Comments (<span class="comment-count">${post.comments_count}</span>)</span>
                </button>
            </div>
        `;

        container.appendChild(postCard);
    });
}

/**
 * Submits a new post creation request
 * Sends text to POST /posts
 */
async function handleCreatePost(e) {
    e.preventDefault();
    const contentTextarea = document.getElementById('post-content');
    const content = contentTextarea.value.trim();

    if (!content) return;

    try {
        const res = await apiFetch('/posts', {
            method: 'POST',
            body: JSON.stringify({ content })
        });

        if (res.ok) {
            showToast('Post published successfully!', 'success');
            contentTextarea.value = '';
            loadFeed(); // Reload feed to show the new post
        } else {
            const data = await res.json();
            showToast(data.detail || 'Could not create post', 'error');
        }
    } catch (err) {
        showToast('Network error while saving post.', 'error');
    }
}

/**
 * Handles liking/unliking a post.
 * Calls POST /posts/{post_id}/likes
 */
async function toggleLike(postId, btnElement) {
    try {
        const res = await apiFetch(`/posts/${postId}/likes`, {
            method: 'POST'
        });

        if (res.ok) {
            const data = await res.json(); // returns { liked: bool, likes_count: int }

            const countLabel = btnElement.querySelector('.like-count');
            const heartIcon = btnElement.querySelector('i');

            countLabel.textContent = data.likes_count;

            if (data.liked) {
                btnElement.classList.add('liked');
                heartIcon.className = 'fa-solid fa-heart'; // Solid fill
                showToast('Post liked!', 'success');
            } else {
                btnElement.classList.remove('liked');
                heartIcon.className = 'fa-regular fa-heart'; // Outline
            }
        }
    } catch (e) {
        console.error('Like toggle failed', e);
    }
}

/**
 * Deletes a post
 * Calls DELETE /posts/{post_id}
 */
async function deletePost(postId) {
    if (!confirm('Are you sure you want to delete this post?')) return;

    try {
        const res = await apiFetch(`/posts/${postId}`, {
            method: 'DELETE'
        });

        if (res.ok) {
            showToast('Post deleted.', 'info');
            loadFeed();
            // If in profile page, reload profile stats
            if (activeTab === 'profile-section') {
                loadProfile();
            }
        } else {
            showToast('Failed to delete post.', 'error');
        }
    } catch (e) {
        showToast('Network error while deleting post.', 'error');
    }
}

// --- USER RELATIONSHIP ACTIONS (FOLLOW / UNFOLLOW) ---

/**
 * Toggles follow state of another user.
 * Calls POST /users/{user_id}/follow
 */
async function toggleFollow(userId, btnElement) {
    try {
        const res = await apiFetch(`/users/${userId}/follow`, {
            method: 'POST'
        });

        if (res.ok) {
            const data = await res.json(); // returns { following: bool, followers_count: int, following_count: int }

            // Save state globally
            followStates[userId] = data.following;

            // Update button visual states on all posts by this author
            document.querySelectorAll('.post-item-card').forEach(card => {
                const followBtn = card.querySelector(`.follow-btn[onclick*="toggleFollow(${userId},"]`);
                if (followBtn) {
                    if (data.following) {
                        followBtn.classList.add('following');
                        followBtn.innerHTML = '<i class="fa-solid fa-user-check"></i> Following';
                    } else {
                        followBtn.classList.remove('following');
                        followBtn.innerHTML = '<i class="fa-solid fa-user-plus"></i> Follow';
                    }
                }
            });

            if (data.following) {
                showToast('User followed!', 'success');
            } else {
                showToast('Unfollowed user.', 'info');
            }

            // Sync stats if viewing active chat header
            const chatFollowBtn = document.getElementById('active-chat-follow-btn');
            if (chatFollowBtn && activeChatContact && activeChatContact.id === userId) {
                if (data.following) {
                    chatFollowBtn.classList.add('following');
                    chatFollowBtn.innerHTML = '<i class="fa-solid fa-user-check"></i> Following';
                } else {
                    chatFollowBtn.classList.remove('following');
                    chatFollowBtn.innerHTML = '<i class="fa-solid fa-user-plus"></i> Follow';
                }
            }

            // Reload user stats for profile count alignment
            fetchUserProfile();
        }
    } catch (e) {
        console.error('Follow action failed', e);
    }
}

// --- DISCUSSION / COMMENTS SYSTEM (MODAL OVERLAY) ---

let activePostCommentsId = null; // Stores post id active in comment modal

/**
 * Loads and displays comments for a single post inside a modal window
 */
async function openComments(postId) {
    activePostCommentsId = postId;
    const modal = document.getElementById('comments-modal');
    const previewContent = document.getElementById('modal-post-preview-content');
    const commentsList = document.getElementById('modal-comments-list');

    commentsList.innerHTML = `<div class="feed-loading"><div class="spinner"></div></div>`;
    modal.classList.remove('hidden');

    // Retrieve full parent post details to construct header preview
    try {
        const postRes = await apiFetch(`/posts/${postId}`);
        if (postRes.ok) {
            const post = await postRes.json();
            const postDate = new Date(post.created_at);
            previewContent.innerHTML = `
                <div class="post-header" style="margin-bottom: 12px;">
                    <div class="post-author-row">
                        <div class="avatar">${post.author.username.substring(0, 2).toUpperCase()}</div>
                        <div class="post-meta-details">
                            <span class="post-author-name">@${post.author.username}</span>
                            <span class="post-time">${postDate.toLocaleDateString()}</span>
                        </div>
                    </div>
                </div>
                <div class="post-body" style="font-size: 15px;">${escapeHTML(post.content)}</div>
            `;
        }
    } catch (e) {
        previewContent.innerHTML = `<p class="text-error">Failed to load post details.</p>`;
    }

    // Retrieve comment list
    try {
        const commentsRes = await apiFetch(`/posts/${postId}/comments`);
        if (commentsRes.ok) {
            const comments = await commentsRes.json();
            renderCommentsList(comments, commentsList);
        } else {
            commentsList.innerHTML = `<p class="text-error" style="text-align: center; padding: 20px;">Could not retrieve comments.</p>`;
        }
    } catch (e) {
        commentsList.innerHTML = `<p class="text-error" style="text-align: center; padding: 20px;">Network error loading comments.</p>`;
    }
}

/**
 * Builds comment items markup inside the modal
 */
function renderCommentsList(comments, container) {
    if (comments.length === 0) {
        container.innerHTML = `
            <div style="text-align: center; padding: 30px 0; color: var(--color-text-muted);">
                <i class="fa-regular fa-comments" style="font-size: 24px; margin-bottom: 8px; display: block; color: var(--color-border);"></i>
                <p>No comments yet. Start the conversation!</p>
            </div>
        `;
        return;
    }

    container.innerHTML = '';

    comments.forEach(comment => {
        const commentDiv = document.createElement('div');
        commentDiv.className = 'comment-item';

        const isOwnComment = comment.author.id === currentUser.id;
        const deleteLink = isOwnComment ? `
            <div class="comment-footer-actions">
                <button class="comment-action-link" onclick="deleteComment(${comment.id})">Delete</button>
            </div>
        ` : '';

        // Safely extract date
        const dateStr = comment.created_at ? new Date(comment.created_at).toLocaleDateString() : '';

        commentDiv.innerHTML = `
            <div class="avatar" style="width: 32px; height: 32px; font-size: 12px; border-width: 1px;">
                ${comment.author.username.substring(0, 2).toUpperCase()}
            </div>
            <div class="comment-card-content">
                <div class="comment-header-row">
                    <span class="comment-author">@${comment.author.username}</span>
                    <span class="comment-date">${dateStr}</span>
                </div>
                <div class="comment-text">${escapeHTML(comment.content)}</div>
                ${deleteLink}
            </div>
        `;
        container.appendChild(commentDiv);
    });
}

/**
 * Publishes a comment to the server.
 * Sends payload to POST /comments
 */
async function handleAddComment(e) {
    e.preventDefault();
    const commentInput = document.getElementById('comment-text-input');
    const content = commentInput.value.trim();

    if (!content || !activePostCommentsId) return;

    try {
        const res = await apiFetch('/comments', {
            method: 'POST',
            body: JSON.stringify({
                content,
                post_id: activePostCommentsId
            })
        });

        if (res.ok) {
            commentInput.value = '';
            showToast('Comment posted!', 'success');

            // Reload comment modal viewport
            openComments(activePostCommentsId);

            // Refresh main feed background counts
            loadFeed();
        } else {
            showToast('Error saving comment.', 'error');
        }
    } catch (err) {
        showToast('Network error posting comment.', 'error');
    }
}

/**
 * Deletes a comment.
 * Calls DELETE /comments/{comment_id}
 */
async function deleteComment(commentId) {
    if (!confirm('Delete this comment?')) return;

    try {
        const res = await apiFetch(`/comments/${commentId}`, {
            method: 'DELETE'
        });

        if (res.ok) {
            showToast('Comment deleted.', 'info');
            openComments(activePostCommentsId);
            loadFeed();
        } else {
            showToast('Unable to delete comment.', 'error');
        }
    } catch (e) {
        showToast('Network error.', 'error');
    }
}

function closeComments() {
    document.getElementById('comments-modal').classList.add('hidden');
    activePostCommentsId = null;
}

// --- PROFILE OPERATIONS ---

/**
 * Gathers current user profile statistics and filters feed to show personal contributions.
 */
async function loadProfile() {
    await fetchUserProfile(); // Refreshes stats counts

    const profilePostsContainer = document.getElementById('profile-posts');
    profilePostsContainer.innerHTML = `<div class="feed-loading"><div class="spinner"></div></div>`;

    try {
        const res = await apiFetch('/posts');
        if (res.ok) {
            allPosts = await res.json();
        }
    } catch (e) {
        console.error('Error fetching posts for profile:', e);
    }

    // Filter global posts locally to display author specific items
    const userPosts = allPosts.filter(p => p.author.id === currentUser.id);

    // Sort posts by created_at descending (newest first)
    userPosts.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    // Render posts to profile feed
    renderPostsList(userPosts, profilePostsContainer);

    // Update Stats counters
    document.getElementById('profile-posts-count').textContent = userPosts.length;
    document.getElementById('profile-followers-count').textContent = currentUser.followers_count || 0;
    document.getElementById('profile-following-count').textContent = currentUser.following_count || 0;
}

// --- DIRECT MESSAGES (DM) SYSTEM ---

/**
 * Initializes direct messaging UI threads from actual backend conversations
 */
async function initDMs() {
    const listContainer = document.getElementById('dm-contacts-list');
    listContainer.innerHTML = '<div class="feed-loading"><div class="spinner"></div></div>';

    try {
        const res = await apiFetch('/conversations');
        if (!res.ok) {
            listContainer.innerHTML = '<p class="text-error" style="padding: 20px; text-align: center;">Could not load conversations.</p>';
            return;
        }
        const contacts = await res.json();

        // Fetch last message for each contact in parallel to display in sidebar
        const contactsWithLastMsg = await Promise.all(contacts.map(async (contact) => {
            try {
                const msgRes = await apiFetch(`/messages/${contact.id}`);
                if (msgRes.ok) {
                    const history = await msgRes.json();
                    const lastMsg = history[history.length - 1];
                    return { ...contact, lastMsg };
                }
            } catch (e) {
                console.error('Error fetching message history for contact', contact.id, e);
            }
            return { ...contact, lastMsg: null };
        }));

        // Sort conversations by last message timestamp descending (most recent first)
        contactsWithLastMsg.sort((a, b) => {
            const timeA = a.lastMsg ? new Date(a.lastMsg.created_at) : new Date(0);
            const timeB = b.lastMsg ? new Date(b.lastMsg.created_at) : new Date(0);
            return timeB - timeA;
        });

        listContainer.innerHTML = '';
        if (contactsWithLastMsg.length === 0) {
            listContainer.innerHTML = '<p style="color: var(--color-text-muted); font-size: 13px; text-align: center; padding: 20px;">No conversations yet.</p>';
            return;
        }

        contactsWithLastMsg.forEach(contact => {
            const lastMsgText = contact.lastMsg ? contact.lastMsg.content : 'No messages yet';
            const lastMsgTime = contact.lastMsg ? formatMessageTime(contact.lastMsg.created_at) : '';

            // Check if unread
            let isUnread = false;
            if (contact.lastMsg && contact.lastMsg.sender_id !== currentUser.id) {
                const lastRead = localStorage.getItem(`lastReadTime_${currentUser.id}_${contact.id}`);
                if (!lastRead || new Date(contact.lastMsg.created_at) > new Date(lastRead)) {
                    if (!(activeChatContact && activeChatContact.id === contact.id)) {
                        isUnread = true;
                    }
                }
            }

            const item = document.createElement('div');
            item.className = `contact-item ${isUnread ? 'unread-contact' : ''}`;
            item.id = `contact-${contact.id}`;
            item.onclick = () => selectDMContact(contact);

            item.innerHTML = `
                <div class="avatar">
                    ${contact.username.substring(0, 2).toUpperCase()}
                </div>
                <div class="contact-meta">
                    <div class="contact-name-row">
                        <span class="contact-name">@${contact.username}</span>
                        <span class="contact-time">${lastMsgTime}</span>
                    </div>
                    <div class="contact-last-msg">${escapeHTML(lastMsgText)}</div>
                </div>
            `;

            listContainer.appendChild(item);
        });

        // Highlight active contact if exists
        if (activeChatContact) {
            const activeItem = document.getElementById(`contact-${activeChatContact.id}`);
            if (activeItem) activeItem.classList.add('active');
        }
    } catch (err) {
        listContainer.innerHTML = '<p class="text-error" style="padding: 20px; text-align: center;">Network error loading conversations.</p>';
    }
}

/**
 * Selects a DM target contact and opens chat viewport
 */
function selectDMContact(contact) {
    activeChatContact = contact;

    // Update read timestamp in localStorage for this contact
    if (currentUser) {
        localStorage.setItem(`lastReadTime_${currentUser.id}_${contact.id}`, new Date().toISOString());
    }

    // Clear unread count when reading a chat
    unreadMessagesCount = 0;
    updateUnreadBadge(0);

    // Manage visual selection states
    document.querySelectorAll('.contact-item').forEach(item => item.classList.remove('active'));
    const item = document.getElementById(`contact-${contact.id}`);
    if (item) item.classList.add('active');

    // Layout changes for mobile (switch pane)
    document.querySelector('.dm-layout').classList.add('in-chat');

    // Show Chat Room
    document.getElementById('chat-landing-state').classList.add('hidden');
    const chatWrapper = document.getElementById('chat-active-state');
    chatWrapper.classList.remove('hidden');

    // Set chat header metadata
    document.getElementById('active-chat-name').textContent = `@${contact.username}`;
    document.getElementById('active-chat-avatar').textContent = contact.username.substring(0, 2).toUpperCase();

    // Set follow indicator state
    const isFollowing = followStates[contact.id] || false;
    const followBtn = document.getElementById('active-chat-follow-btn');
    if (followBtn) {
        if (isFollowing) {
            followBtn.classList.add('following');
            followBtn.innerHTML = '<i class="fa-solid fa-user-check"></i> Following';
        } else {
            followBtn.classList.remove('following');
            followBtn.innerHTML = '<i class="fa-solid fa-user-plus"></i> Follow';
        }
        followBtn.onclick = () => toggleFollow(contact.id, followBtn);
    }

    // Set up polling for messages
    if (chatPollInterval) clearInterval(chatPollInterval);
    loadDMMessages();
    chatPollInterval = setInterval(loadDMMessages, 3000);
}

/**
 * Loads DM conversation list from backend and renders them
 */
async function loadDMMessages() {
    if (!activeChatContact) return;

    const messagesContainer = document.getElementById('chat-messages-container');

    try {
        const res = await apiFetch(`/messages/${activeChatContact.id}`);
        if (res.ok) {
            const history = await res.json();

            // Check if we need to update message content to avoid scroll jumps
            const currentMsgCount = messagesContainer.querySelectorAll('.message-bubble-wrapper').length;
            if (history.length === currentMsgCount) {
                return;
            }

            // If new messages are received and last one is from sender, mark as read
            if (history.length > 0) {
                const lastMsg = history[history.length - 1];
                if (lastMsg.sender_id !== currentUser.id) {
                    if (activeTab === 'dms-section' && activeChatContact && activeChatContact.id === lastMsg.sender_id) {
                        localStorage.setItem(`lastReadTime_${currentUser.id}_${lastMsg.sender_id}`, new Date().toISOString());
                    }
                }
            }

            messagesContainer.innerHTML = '';

            if (history.length === 0) {
                messagesContainer.innerHTML = `
                    <div class="chat-placeholder" style="flex-grow: 1;">
                        <p style="color: var(--color-text-muted); font-size: 13px;">This is the beginning of your chat history with @${activeChatContact.username}.</p>
                    </div>
                `;
                return;
            }

            history.forEach(msg => {
                const msgWrapper = document.createElement('div');
                const isSent = msg.sender_id === currentUser.id;
                msgWrapper.className = `message-bubble-wrapper ${isSent ? 'sent' : 'received'}`;

                const timeStr = formatMessageTime(msg.created_at);

                msgWrapper.innerHTML = `
                    <div class="message-bubble">${escapeHTML(msg.content)}</div>
                    <span class="message-time">${timeStr}</span>
                `;
                messagesContainer.appendChild(msgWrapper);
            });

            // Scroll chat area to the bottom
            messagesContainer.scrollTop = messagesContainer.scrollHeight;
        }
    } catch (e) {
        console.error('Error loading DM messages:', e);
    }
}

/**
 * Process sending a DM message to the backend
 */
async function handleSendDM(e) {
    e.preventDefault();
    const input = document.getElementById('dm-message-input');
    const content = input.value.trim();

    if (!content || !activeChatContact) return;

    try {
        const res = await apiFetch('/messages', {
            method: 'POST',
            body: JSON.stringify({
                receiver_id: activeChatContact.id,
                content: content
            })
        });

        if (res.ok) {
            input.value = '';
            input.focus();

            // Reload messages immediately
            await loadDMMessages();

            // Refresh sidebar contact previews
            initDMs();
        } else {
            const errData = await res.json();
            showToast(errData.detail || 'Could not send message.', 'error');
        }
    } catch (err) {
        showToast('Network error sending message.', 'error');
    }
}

function formatMessageTime(isoString) {
    const date = new Date(isoString);
    return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: true });
}

function exitChatRoom() {
    if (chatPollInterval) {
        clearInterval(chatPollInterval);
        chatPollInterval = null;
    }
    document.querySelector('.dm-layout').classList.remove('in-chat');
    activeChatContact = null;
    document.querySelectorAll('.contact-item').forEach(item => item.classList.remove('active'));
    document.getElementById('chat-landing-state').classList.remove('hidden');
    document.getElementById('chat-active-state').classList.add('hidden');
}

/**
 * Updates the Messages badge count in red
 */
function updateUnreadBadge(count) {
    const badge = document.getElementById('dm-unread-badge');
    if (!badge) return;

    localStorage.setItem('unreadMessagesCount', count);
    if (count > 0) {
        badge.textContent = count;
        badge.classList.remove('hidden');
        badge.style.display = 'inline-block';
    } else {
        badge.classList.add('hidden');
        badge.style.display = 'none';
    }
}

// --- VIEW / LAYOUT CONTROLLER ---

function switchToAppView() {
    document.getElementById('auth-view').classList.add('hidden');
    document.getElementById('app-view').classList.remove('hidden');
}

function switchToAuthView() {
    document.getElementById('app-view').classList.add('hidden');
    document.getElementById('auth-view').classList.remove('hidden');

    // Reset forms
    document.getElementById('login-form').reset();
    document.getElementById('signup-form').reset();
}

/**
 * Changes active tab and triggers corresponding page load handlers
 */
function switchTab(targetTabId) {
    // Clear chat polling interval if switching away
    if (chatPollInterval) {
        clearInterval(chatPollInterval);
        chatPollInterval = null;
    }

    // Hide all sections
    document.querySelectorAll('.content-section').forEach(sec => sec.classList.add('hidden'));

    // Show target section
    document.getElementById(targetTabId).classList.remove('hidden');

    // Clear unread count when opening the DM section
    if (targetTabId === 'dms-section') {
        unreadMessagesCount = 0;
        updateUnreadBadge(0);
    }

    // Update navigation sidebar active visual state
    document.querySelectorAll('.nav-item').forEach(item => {
        const itemId = item.getAttribute('id');
        const target = item.getAttribute('data-target');

        if (target === targetTabId) {
            if (targetTabId === 'feed-section') {
                if (currentFeedSource === 'following' && itemId === 'nav-feed') {
                    item.classList.add('active');
                } else if (currentFeedSource === 'explore' && itemId === 'nav-feed-secondary') {
                    item.classList.add('active');
                } else {
                    item.classList.remove('active');
                }
            } else {
                item.classList.add('active');
            }
        } else {
            item.classList.remove('active');
        }
    });

    activeTab = targetTabId;

    // Load data specific to tabs on activation
    if (targetTabId === 'feed-section') {
        loadFeed();
    } else if (targetTabId === 'profile-section') {
        loadProfile();
    } else if (targetTabId === 'dms-section') {
        initDMs();
        exitChatRoom(); // Reset single pane chat layout on visit
    }

    // Collapse mobile drawer if open
    closeMobileSidebar();
}

// Drawer helpers
function toggleMobileSidebar() {
    const sidebar = document.getElementById('sidebar-nav');
    const overlay = document.getElementById('nav-overlay');
    const hamBtn = document.getElementById('hamburger-btn');

    sidebar.classList.toggle('active');
    overlay.classList.toggle('active');
    hamBtn.classList.toggle('active');
}

function closeMobileSidebar() {
    const sidebar = document.getElementById('sidebar-nav');
    const overlay = document.getElementById('nav-overlay');
    const hamBtn = document.getElementById('hamburger-btn');

    sidebar.classList.remove('active');
    overlay.classList.remove('active');
    hamBtn.classList.remove('active');
}

// --- EVENT LISTENERS REGISTRATION ---
function setupEventListeners() {
    // Auth Toggles
    document.getElementById('switch-to-signup').addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('login-form').classList.add('hidden');
        document.getElementById('signup-form').classList.remove('hidden');
        document.getElementById('auth-subtitle').textContent = 'Create your account to join AeroSocial.';
    });

    document.getElementById('switch-to-login').addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('signup-form').classList.add('hidden');
        document.getElementById('login-form').classList.remove('hidden');
        document.getElementById('auth-subtitle').textContent = 'Welcome back! Please enter your details.';
    });

    // Form Submissions
    document.getElementById('login-form').addEventListener('submit', handleLogin);
    document.getElementById('signup-form').addEventListener('submit', handleSignup);
    document.getElementById('create-post-form').addEventListener('submit', handleCreatePost);
    document.getElementById('add-comment-form').addEventListener('submit', handleAddComment);
    document.getElementById('dm-input-form').addEventListener('submit', handleSendDM);

    // Sidebar tab triggers
    document.querySelectorAll('.nav-item').forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const target = item.getAttribute('data-target');
            const itemId = item.getAttribute('id');

            if (itemId === 'nav-feed') {
                currentFeedSource = 'following';
            } else if (itemId === 'nav-feed-secondary') {
                currentFeedSource = 'explore';
            }

            switchTab(target);
        });
    });

    // Feed Toggles
    const followingBtn = document.getElementById('feed-tab-following');
    const exploreBtn = document.getElementById('feed-tab-explore');
    if (followingBtn && exploreBtn) {
        followingBtn.addEventListener('click', () => setFeedSource('following'));
        exploreBtn.addEventListener('click', () => setFeedSource('explore'));
    }

    // Logout
    document.getElementById('logout-btn').addEventListener('click', handleLogout);

    // Hamburger Mobile trigger
    document.getElementById('hamburger-btn').addEventListener('click', toggleMobileSidebar);
    document.getElementById('nav-overlay').addEventListener('click', closeMobileSidebar);

    // Modal close
    document.getElementById('close-comments-modal').addEventListener('click', closeComments);

    // Add mobile-specific chat header back button dynamic support
    const chatHeader = document.querySelector('.chat-header');
    const backBtn = document.createElement('button');
    backBtn.className = 'chat-back-btn btn hidden';
    backBtn.innerHTML = '<i class="fa-solid fa-angle-left"></i>';
    backBtn.onclick = exitChatRoom;
    chatHeader.insertBefore(backBtn, chatHeader.firstChild);

    // Set initial unread badge value
    updateUnreadBadge(unreadMessagesCount);
}

// --- FEED SOURCE SELECTOR AND CHAT TRANSITION HELPERS ---

/**
 * Updates the current feed source filter and reloads feed posts
 */
function setFeedSource(source) {
    currentFeedSource = source;
    loadFeed();

    // Update navigation sidebar active visual state
    document.querySelectorAll('.nav-item').forEach(item => {
        const itemId = item.getAttribute('id');
        const target = item.getAttribute('data-target');

        if (activeTab === 'feed-section') {
            if (target === 'feed-section') {
                if (source === 'following' && itemId === 'nav-feed') {
                    item.classList.add('active');
                } else if (source === 'explore' && itemId === 'nav-feed-secondary') {
                    item.classList.add('active');
                } else {
                    item.classList.remove('active');
                }
            } else {
                item.classList.remove('active');
            }
        } else {
            if (target !== activeTab) {
                item.classList.remove('active');
            }
        }
    });
}

/**
 * Transitions the view to the DM chat room with the target user
 */
function startChatWithUser(userId, username) {
    // Switch to DM tab
    switchTab('dms-section');

    // Construct contact object
    const contact = {
        id: userId,
        username: username
    };

    selectOrCreateDMContact(contact);
}

/**
 * Activates and initiates a DM session with a contact, creating it if not listed
 */
function selectOrCreateDMContact(contact) {
    activeChatContact = contact;

    // Update read timestamp in localStorage for this contact
    if (currentUser) {
        localStorage.setItem(`lastReadTime_${currentUser.id}_${contact.id}`, new Date().toISOString());
    }

    // Clear unread count when reading a chat
    unreadMessagesCount = 0;
    updateUnreadBadge(0);

    // Switch pane for mobile
    const dmLay = document.querySelector('.dm-layout');
    if (dmLay) dmLay.classList.add('in-chat');

    // Show Chat Room
    const landing = document.getElementById('chat-landing-state');
    if (landing) landing.classList.add('hidden');

    const chatWrapper = document.getElementById('chat-active-state');
    if (chatWrapper) chatWrapper.classList.remove('hidden');

    // Set chat header details
    const activeName = document.getElementById('active-chat-name');
    const activeAvatar = document.getElementById('active-chat-avatar');
    if (activeName) activeName.textContent = `@${contact.username}`;
    if (activeAvatar) activeAvatar.textContent = contact.username.substring(0, 2).toUpperCase();

    // Sync follow button state in active chat header
    const isFollowing = followStates[contact.id] || false;
    const followBtn = document.getElementById('active-chat-follow-btn');
    if (followBtn) {
        if (isFollowing) {
            followBtn.classList.add('following');
            followBtn.innerHTML = '<i class="fa-solid fa-user-check"></i> Following';
        } else {
            followBtn.classList.remove('following');
            followBtn.innerHTML = '<i class="fa-solid fa-user-plus"></i> Follow';
        }
        followBtn.onclick = () => toggleFollow(contact.id, followBtn);
    }

    // Fetch and poll messages
    if (chatPollInterval) clearInterval(chatPollInterval);
    loadDMMessages();
    chatPollInterval = setInterval(loadDMMessages, 3000);

    // Render item dynamically in sidebar if not already present
    const existingItem = document.getElementById(`contact-${contact.id}`);
    if (!existingItem) {
        const listContainer = document.getElementById('dm-contacts-list');
        if (listContainer) {
            // Remove empty placeholder message if present
            const placeholder = listContainer.querySelector('p');
            if (placeholder) placeholder.remove();

            const item = document.createElement('div');
            item.className = 'contact-item active';
            item.id = `contact-${contact.id}`;
            item.onclick = () => selectDMContact(contact);
            item.innerHTML = `
                <div class="avatar">
                    ${contact.username.substring(0, 2).toUpperCase()}
                </div>
                <div class="contact-meta">
                    <div class="contact-name-row">
                        <span class="contact-name">@${contact.username}</span>
                        <span class="contact-time"></span>
                    </div>
                    <div class="contact-last-msg">Starting new conversation...</div>
                </div>
            `;
            listContainer.insertBefore(item, listContainer.firstChild);
        }
    } else {
        // Manage visual selection
        document.querySelectorAll('.contact-item').forEach(item => item.classList.remove('active'));
        existingItem.classList.add('active');
    }
}

// --- GENERAL UTILITY FUNCTIONS ---

/**
 * Creates dynamic glowing notifications at the top right of the viewport
 */
function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;

    // Set icons matching types
    let iconClass = 'fa-solid fa-circle-info';
    if (type === 'success') iconClass = 'fa-solid fa-circle-check';
    if (type === 'error') iconClass = 'fa-solid fa-triangle-exclamation';

    toast.innerHTML = `
        <i class="${iconClass}"></i>
        <span>${message}</span>
    `;

    container.appendChild(toast);

    // Auto-destruct notifications after 4 seconds
    setTimeout(() => {
        toast.style.animation = 'fadeIn 0.3s reverse forwards';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

/**
 * Sanitizes user inputs to prevent HTML injection (XSS attacks)
 */
function escapeHTML(str) {
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

/**
 * Password Visibility Toggle helper
 */
function togglePasswordVisibility(fieldId) {
    const input = document.getElementById(fieldId);
    const button = input.nextElementSibling;
    const icon = button.querySelector('i');

    if (input.type === 'password') {
        input.type = 'text';
        icon.className = 'fa-regular fa-eye-slash';
    } else {
        input.type = 'password';
        icon.className = 'fa-regular fa-eye';
    }
}

/**
 * Starts global polling for unread messages.
 */
function startGlobalPolling() {
    if (globalPollInterval) clearInterval(globalPollInterval);
    globalPollInterval = setInterval(checkUnreadMessages, 5000);
    checkUnreadMessages();
}

/**
 * Stops global polling for unread messages.
 */
function stopGlobalPolling() {
    if (globalPollInterval) {
        clearInterval(globalPollInterval);
        globalPollInterval = null;
    }
}

/**
 * Periodically checks for new messages and updates unread count/badges.
 */
async function checkUnreadMessages() {
    if (!currentUser) return;
    try {
        const res = await apiFetch('/conversations');
        if (!res.ok) return;
        const contacts = await res.json();

        let totalUnread = 0;
        await Promise.all(contacts.map(async (contact) => {
            try {
                const msgRes = await apiFetch(`/messages/${contact.id}`);
                if (msgRes.ok) {
                    const history = await msgRes.json();
                    const lastMsg = history[history.length - 1];
                    let isUnread = false;

                    if (lastMsg && lastMsg.sender_id !== currentUser.id) {
                        const lastRead = localStorage.getItem(`lastReadTime_${currentUser.id}_${contact.id}`);
                        if (!lastRead || new Date(lastMsg.created_at) > new Date(lastRead)) {
                            if (activeTab === 'dms-section' && activeChatContact && activeChatContact.id === contact.id) {
                                localStorage.setItem(`lastReadTime_${currentUser.id}_${contact.id}`, new Date().toISOString());
                            } else {
                                totalUnread++;
                                isUnread = true;
                            }
                        }
                    }

                    // Update sidebar contact item if it exists in the DOM
                    const item = document.getElementById(`contact-${contact.id}`);
                    if (item) {
                        const lastMsgText = lastMsg ? lastMsg.content : 'No messages yet';
                        const lastMsgTime = lastMsg ? formatMessageTime(lastMsg.created_at) : '';

                        const lastMsgEl = item.querySelector('.contact-last-msg');
                        const timeEl = item.querySelector('.contact-time');

                        if (lastMsgEl) lastMsgEl.textContent = lastMsgText;
                        if (timeEl) timeEl.textContent = lastMsgTime;

                        if (isUnread) {
                            item.classList.add('unread-contact');
                        } else {
                            item.classList.remove('unread-contact');
                        }
                    }
                }
            } catch (e) {
                console.error(e);
            }
        }));

        unreadMessagesCount = totalUnread;
        updateUnreadBadge(unreadMessagesCount);
    } catch (err) {
        console.error('Error polling unread messages:', err);
    }
}
