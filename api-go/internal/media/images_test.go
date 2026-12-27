package media

import "testing"

func TestValidURL(t *testing.T) {
	const id = "2cdc28f0-017a-4b1e-9d5c-0a1b2c3d4e5f"
	img := New(Config{BaseURL: "https://media.example.com/"})
	ok := []string{"", "https://media.example.com/i/" + id + ".jpg"}
	bad := []string{
		"https://media.example.com.evil.example/i/" + id + ".jpg",
		"http://media.example.com/i/" + id + ".jpg",
		"https://evil.example/i/" + id + ".jpg",
		"https://media.example.com/i/" + id + ".jpg?track=1",
		"https://media.example.com/i/../" + id + ".jpg",
		"https://media.example.com/i/x.svg",
		"javascript:alert(1)",
	}
	for _, u := range ok {
		if !img.ValidURL(u) {
			t.Errorf("rejected %q", u)
		}
	}
	for _, u := range bad {
		if img.ValidURL(u) {
			t.Errorf("accepted %q", u)
		}
	}
	if New(Config{}).ValidURL("/i/" + id + ".jpg") {
		t.Error("an unconfigured store accepted an image address")
	}
}
