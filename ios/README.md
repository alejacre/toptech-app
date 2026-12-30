# TŌPTĒCH for iOS

Native SwiftUI app for iOS 17 and later. It used the same backend and accounts as the web app in the parent folder.

It needs a Mac with Xcode 16 and [XcodeGen](https://github.com/yonaskolb/XcodeGen):

```sh
brew install xcodegen
xcodegen generate
open TopTech.xcodeproj
```

Add the launch argument `-UITestMockBackend` to try it with sample data and no network; the sign-up code is `123456`. Add `-UITestSignedIn` as well to start signed in.

The server addresses in `Config/*.xcconfig` are examples. Point them to your own Convex project in `Config/Local.xcconfig`, which git ignores.
