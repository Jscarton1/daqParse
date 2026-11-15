from django.contrib.auth.models import User
from rest_framework import permissions, viewsets, generics
from .serializers import UserSerializer, RegisterSerializer

class UserViewSet(viewsets.ModelViewSet):

    #api endpoint that allows users to be viewed or edited

    queryset = User.objects.all().order_by("-date_joined")
    serializer_class = UserSerializer
    permission_classes = [permissions.IsAuthenticated]

class RegisterView(generics.CreateAPIView):
    queryset = User.objects.all()
    serializer_class = RegisterSerializer
    permission_classes = [permissions.AllowAny]



